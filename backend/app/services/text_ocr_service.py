"""OpenCV text-region proposals and Tesseract OCR over reviewed chapter boxes."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import logging
import uuid

import cv2
import numpy as np
from PIL import Image

from app.core.config import Settings, get_settings
from app.schemas.text_ocr import OcrChapterRequest, OcrChapterStatus, PageTextBoxes, TextBox
from app.services.chapter_service import ChapterService, PageNotFoundError
from app.services.image_service import ImageService
from app.services import text_ocr_store

logger = logging.getLogger(__name__)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class TextOcrService:
    _jobs: dict[str, OcrChapterStatus] = {}
    _tasks: dict[str, asyncio.Task] = {}

    def __init__(self, settings: Settings | None = None, chapter_service: ChapterService | None = None):
        self.settings = settings or get_settings()
        self.chapter_service = chapter_service or ChapterService(settings=self.settings)

    def _page(self, chapter_id: str, page_num: int):
        chapter = self.chapter_service.get_chapter(chapter_id)
        for page in chapter.pages:
            if page.page_number == page_num:
                return page
        raise PageNotFoundError(f"Page {page_num} not found in chapter '{chapter_id}'")

    def get_page(self, chapter_id: str, page_num: int) -> PageTextBoxes:
        page = self._page(chapter_id, page_num)
        saved = text_ocr_store.load_page(self.settings.RESULTS_DIR, chapter_id, page_num)
        if saved:
            return saved
        image = ImageService.load_image(page.file_path)
        return PageTextBoxes(page=page_num, image_width=image.width, image_height=image.height)

    @staticmethod
    def detect_regions(image: Image.Image) -> list[list[int]]:
        """Propose text-like regions by joining nearby high-contrast glyph contours."""
        rgb = np.asarray(image.convert("RGB"))
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
        scale = min(2.0, max(1.0, 1800 / max(gray.shape)))
        if scale > 1:
            gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        binary = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                       cv2.THRESH_BINARY_INV, 31, 11)
        # Join glyphs into word/line candidates while keeping large panel art out.
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(9, gray.shape[1] // 110), 3))
        joined = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel)
        contours, _ = cv2.findContours(joined, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        boxes: list[list[int]] = []
        inv = 1 / scale
        for contour in contours:
            x, y, w, h = cv2.boundingRect(contour)
            area = w * h
            if area < max(90, gray.shape[1] * gray.shape[0] * 0.000012) or h < 7 or w < 8:
                continue
            if h > gray.shape[0] * 0.16 or w > gray.shape[1] * 0.85:
                continue
            if w / max(h, 1) > 28:
                continue
            pad_x, pad_y = max(4, int(h * .16)), max(3, int(h * .14))
            x1, y1 = max(0, x - pad_x), max(0, y - pad_y)
            x2, y2 = min(gray.shape[1], x + w + pad_x), min(gray.shape[0], y + h + pad_y)
            boxes.append([round(y1 * inv), round(x1 * inv), round(y2 * inv), round(x2 * inv)])
        boxes.sort(key=lambda b: (b[0], b[1]))
        return boxes

    def detect_page(self, chapter_id: str, page_num: int) -> PageTextBoxes:
        page = self._page(chapter_id, page_num)
        image = ImageService.load_image(page.file_path)
        old = text_ocr_store.load_page(self.settings.RESULTS_DIR, chapter_id, page_num)
        boxes = [TextBox(id=uuid.uuid4().hex[:12], bbox=b) for b in self.detect_regions(image)]
        if old and old.reviewed:
            return old
        result = PageTextBoxes(page=page_num, image_width=image.width, image_height=image.height,
                               boxes=boxes, updated_at=_now())
        text_ocr_store.save_page(self.settings.RESULTS_DIR, chapter_id, result)
        return result

    def detect_chapter(self, chapter_id: str) -> list[PageTextBoxes]:
        chapter = self.chapter_service.get_chapter(chapter_id)
        return [self.detect_page(chapter_id, page.page_number) for page in chapter.pages]

    def save_page(self, chapter_id: str, page_num: int, boxes: list[dict]) -> PageTextBoxes:
        page = self._page(chapter_id, page_num)
        image = ImageService.load_image(page.file_path)
        normalized: list[TextBox] = []
        existing = text_ocr_store.load_page(self.settings.RESULTS_DIR, chapter_id, page_num)
        existing_by_id = {box.id: box for box in existing.boxes} if existing else {}
        for item in boxes:
            ymin, xmin, ymax, xmax = item["bbox"]
            bbox = [max(0, int(ymin)), max(0, int(xmin)), min(image.height, int(ymax)), min(image.width, int(xmax))]
            if bbox[2] <= bbox[0] or bbox[3] <= bbox[1]:
                raise ValueError(f"Invalid text box coordinates: {bbox}")
            box_id = item.get("id") or uuid.uuid4().hex[:12]
            old_box = existing_by_id.get(box_id)
            same_region = old_box is not None and old_box.bbox == bbox
            ocr_done = bool(item.get("ocr_done", False)) and same_region and (old_box is None or not old_box.excluded or item.get("excluded", False))
            normalized.append(TextBox(id=box_id, bbox=bbox,
                source=item.get("source", "manual"), speaker_id=item.get("speaker_id"),
                speaker_name=item.get("speaker_name"), utterance=item.get("utterance", "spoken"),
                text=item.get("text", ""), confidence=item.get("confidence"),
                excluded=item.get("excluded", False),
                ocr_done=ocr_done))
        result = PageTextBoxes(page=page_num, image_width=image.width, image_height=image.height,
                               reviewed=True, boxes=normalized, updated_at=_now())
        text_ocr_store.save_page(self.settings.RESULTS_DIR, chapter_id, result)
        return result

    def get_status(self, chapter_id: str) -> OcrChapterStatus:
        self.chapter_service.get_chapter(chapter_id)
        return self._jobs.get(chapter_id) or OcrChapterStatus(chapter_id=chapter_id)

    def start_ocr(self, chapter_id: str, request: OcrChapterRequest) -> OcrChapterStatus:
        chapter = self.chapter_service.get_chapter(chapter_id)
        current = self._jobs.get(chapter_id)
        if current and current.status == "running":
            return current
        pages = [p for p in chapter.pages if request.pages is None or p.page_number in request.pages]
        unreviewed = [p.page_number for p in pages
                      if not (data := text_ocr_store.load_page(self.settings.RESULTS_DIR, chapter_id, p.page_number))
                      or not data.reviewed]
        if unreviewed:
            raise ValueError(f"Review and save text boxes on every selected page before OCR: {unreviewed}")
        job = OcrChapterStatus(chapter_id=chapter_id, status="running", total_pages=len(pages),
                               message="Starting OCR for reviewed text boxes")
        self._jobs[chapter_id] = job
        self._tasks[chapter_id] = asyncio.create_task(self._run_ocr(chapter_id, pages, request, job))
        return job

    async def _run_ocr(self, chapter_id: str, pages: list, request: OcrChapterRequest, job: OcrChapterStatus):
        try:
            import pytesseract
            for page in pages:
                job.current_page = page.page_number
                data = text_ocr_store.load_page(self.settings.RESULTS_DIR, chapter_id, page.page_number)
                if data is None or not data.reviewed:
                    job.processed_pages += 1
                    continue
                image = ImageService.load_image(page.file_path).convert("RGB")
                for box in data.boxes:
                    if box.excluded:
                        box.ocr_done = False
                        continue
                    ymin, xmin, ymax, xmax = box.bbox
                    crop = image.crop((xmin, ymin, xmax, ymax))
                    gray = cv2.cvtColor(np.asarray(crop), cv2.COLOR_RGB2GRAY)
                    gray = cv2.resize(gray, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
                    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
                    result = await asyncio.to_thread(pytesseract.image_to_data, binary,
                        lang=request.language, config="--psm 6", output_type=pytesseract.Output.DICT)
                    words, confidences = [], []
                    for word, confidence in zip(result.get("text", []), result.get("conf", [])):
                        word = word.strip()
                        try:
                            conf = float(confidence)
                        except (TypeError, ValueError):
                            conf = -1
                        if word and conf >= 0:
                            words.append(word)
                            confidences.append(conf / 100)
                    box.text = " ".join(words)
                    box.confidence = sum(confidences) / len(confidences) if confidences else None
                    box.ocr_done = True
                    job.processed_boxes += 1
                data.updated_at = _now()
                text_ocr_store.save_page(self.settings.RESULTS_DIR, chapter_id, data)
                job.processed_pages += 1
            job.status = "completed"
            job.current_page = None
            job.message = f"OCR completed for {job.processed_boxes} text box(es)."
        except Exception as exc:
            logger.exception("Chapter OCR failed: %s", exc)
            job.status = "failed"
            job.error = str(exc)
            job.message = f"OCR failed: {exc}"

