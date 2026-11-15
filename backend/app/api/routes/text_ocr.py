"""Text box detection, manual review and chapter-level Tesseract OCR."""

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import PlainTextResponse

from app.schemas.text_ocr import (
    ChapterSummarySave,
    ChapterSummaryState,
    ChapterSummaryDraft,
    OcrChapterRequest,
    OcrChapterStatus,
    PageTextBoxes,
    SaveTextBoxesRequest,
)
from app.services.chapter_service import ChapterNotFoundError, PageNotFoundError
from app.services.text_ocr_service import TextOcrService
from app.services.chapter_summary_service import (
    ChapterSummaryPrerequisiteError,
    ChapterSummaryService,
)
from app.services import text_ocr_store

router = APIRouter(prefix="/chapters/{chapter_id}", tags=["text-ocr"])
export_router = APIRouter(prefix="/text-ocr/export", tags=["text-ocr-export"])


def _not_found(exc: Exception) -> HTTPException:
    return HTTPException(status_code=404, detail=str(exc))


@router.post("/text-ocr/detect")
def detect_chapter_text_boxes(chapter_id: str) -> list[PageTextBoxes]:
    try:
        return TextOcrService().detect_chapter(chapter_id)
    except ChapterNotFoundError as exc:
        raise _not_found(exc) from exc


@router.post("/text-ocr/pages/{page_num}/detect", response_model=PageTextBoxes)
def detect_text_boxes(chapter_id: str, page_num: int) -> PageTextBoxes:
    try:
        return TextOcrService().detect_page(chapter_id, page_num)
    except (ChapterNotFoundError, PageNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/pages/{page_num}/text-boxes", response_model=PageTextBoxes)
def get_text_boxes(chapter_id: str, page_num: int) -> PageTextBoxes:
    try:
        return TextOcrService().get_page(chapter_id, page_num)
    except (ChapterNotFoundError, PageNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.put("/pages/{page_num}/text-boxes", response_model=PageTextBoxes)
def save_text_boxes(chapter_id: str, page_num: int, payload: SaveTextBoxesRequest) -> PageTextBoxes:
    try:
        return TextOcrService().save_page(chapter_id, page_num, [box.model_dump() for box in payload.boxes])
    except (ChapterNotFoundError, PageNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/text-ocr/run", response_model=OcrChapterStatus)
async def run_chapter_ocr(chapter_id: str, payload: OcrChapterRequest | None = None) -> OcrChapterStatus:
    try:
        return TextOcrService().start_ocr(chapter_id, payload or OcrChapterRequest())
    except ChapterNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/text-ocr/status", response_model=OcrChapterStatus)
def chapter_ocr_status(chapter_id: str) -> OcrChapterStatus:
    try:
        return TextOcrService().get_status(chapter_id)
    except ChapterNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/summary", response_model=ChapterSummaryState)
def get_chapter_summary(chapter_id: str) -> ChapterSummaryState:
    try:
        return ChapterSummaryService().get_summary(chapter_id)
    except ChapterNotFoundError as exc:
        raise _not_found(exc) from exc


@router.put("/summary", response_model=ChapterSummaryState)
def save_chapter_summary(chapter_id: str, payload: ChapterSummarySave) -> ChapterSummaryState:
    try:
        return ChapterSummaryService().save_summary(chapter_id, payload.summary)
    except ChapterNotFoundError as exc:
        raise _not_found(exc) from exc


@router.post("/summary/draft", response_model=ChapterSummaryDraft)
async def draft_chapter_summary(chapter_id: str) -> ChapterSummaryDraft:
    try:
        return await ChapterSummaryService().draft_summary(chapter_id)
    except ChapterNotFoundError as exc:
        raise _not_found(exc) from exc
    except ChapterSummaryPrerequisiteError as exc:
        raise HTTPException(status_code=409, detail={
            "message": str(exc), "missing_ocr_pages": exc.missing_ocr_pages,
        }) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _chapter_payload(chapter_ids: list[str]) -> list[dict]:
    service = TextOcrService()
    summary_service = ChapterSummaryService(settings=service.settings, chapter_service=service.chapter_service)
    output = []
    for chapter_id in chapter_ids:
        chapter = service.chapter_service.get_chapter(chapter_id)
        summary = summary_service.get_summary(chapter_id).summary.strip()
        pages = []
        for page in chapter.pages:
            data = text_ocr_store.load_page(service.settings.RESULTS_DIR, chapter_id, page.page_number)
            entries = [] if data is None else [
                {"id": box.id, "text": box.text, "bbox": box.bbox,
                 "speaker_id": box.speaker_id, "speaker": box.speaker_name or box.speaker_id,
                 "utterance": box.utterance, "confidence": box.confidence}
                for box in sorted(data.boxes, key=lambda item: (item.bbox[0], item.bbox[1]))
                if box.text.strip() and not box.excluded
            ]
            if entries:
                pages.append({"page": page.page_number, "texts": entries})
        output.append({"chapter_id": chapter.id, "title": chapter.title, "summary": summary, "pages": pages})
    return output


@export_router.get("/txt", response_class=PlainTextResponse)
def export_text_txt(chapter_ids: list[str] = Query(..., min_length=1)) -> PlainTextResponse:
    try:
        chapters = _chapter_payload(chapter_ids)
    except ChapterNotFoundError as exc:
        raise _not_found(exc) from exc
    missing = [{"id": item["chapter_id"], "title": item["title"]}
               for item in chapters if not item["summary"]]
    if missing:
        raise HTTPException(status_code=409, detail={
            "message": "Isi ringkasan setiap chapter sebelum ekspor.",
            "missing_summaries": missing,
        })
    lines: list[str] = []
    for chapter in chapters:
        lines.extend([f"=== CHAPTER: {chapter['title']} ({chapter['chapter_id']}) ===",
                      f"[Ringkasan]: {chapter['summary']}", ""])
        for page in chapter["pages"]:
            for text in page["texts"]:
                speaker = text["speaker"] or "Narator"
                suffix = "-inner" if text["utterance"] == "thought" else ""
                line = " ".join(text["text"].splitlines()).strip()
                if line:
                    lines.append(f"[{speaker}{suffix}]: {line}")
        lines.append("")
    return PlainTextResponse("\n".join(lines), headers={"Content-Disposition": 'attachment; filename="chapter-texts.txt"'})
