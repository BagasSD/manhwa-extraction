"""Manual chapter summaries and whole-chapter Ollama draft generation."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from app.core.config import Settings, get_settings
from app.schemas.chapter_context import ChapterContext
from app.schemas.text_ocr import ChapterSummaryDraft, ChapterSummaryState
from app.services.chapter_context_service import ChapterContextService
from app.services.chapter_service import ChapterService
from app.services.character_identity_service import CharacterIdentityService, project_title_for_chapter
from app.services.ollama_service import OllamaService
from app.services import text_ocr_store

logger = logging.getLogger(__name__)


class ChapterSummaryPrerequisiteError(ValueError):
    def __init__(self, message: str, missing_ocr_pages: list[int]):
        super().__init__(message)
        self.missing_ocr_pages = missing_ocr_pages


class ChapterSummaryService:
    def __init__(
        self,
        settings: Settings | None = None,
        chapter_service: ChapterService | None = None,
        context_service: ChapterContextService | None = None,
        ollama_service: OllamaService | None = None,
        identity_service: CharacterIdentityService | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.chapter_service = chapter_service or ChapterService(settings=self.settings)
        self.context_service = context_service
        self.ollama_service = ollama_service
        self.identity_service = identity_service or CharacterIdentityService(settings=self.settings)

    def _context_path(self, chapter_id: str) -> Path:
        return self.settings.RESULTS_DIR / chapter_id / "context.json"

    def _ollama(self) -> OllamaService:
        if self.ollama_service is None:
            # Summary input is sent to the user's local Gemma model, never the
            # optional Ollama Cloud endpoint used by other app features.
            local_settings = self.settings.model_copy(update={
                "OLLAMA_IS_CLOUD": False,
                "OLLAMA_API_KEY": None,
                "OLLAMA_API_TOKEN": None,
            })
            self.ollama_service = OllamaService(settings=local_settings)
        return self.ollama_service

    def _visual_payload(self, chapter_id: str) -> dict[str, Any]:
        if self.context_service is None:
            self.context_service = ChapterContextService(settings=self.settings, ollama_service=self._ollama())
        return self.context_service.prepare_pages_payload(chapter_id)

    def _context_or_empty(self, chapter_id: str, title: str) -> ChapterContext:
        context_path = self._context_path(chapter_id)
        if not context_path.is_file():
            return ChapterContext(chapter_id=chapter_id, title=title)
        try:
            return ChapterContext.model_validate_json(context_path.read_text(encoding="utf-8"))
        except Exception as exc:
            raise ValueError(f"Could not read chapter context: {exc}") from exc

    def get_summary(self, chapter_id: str) -> ChapterSummaryState:
        chapter = self.chapter_service.get_chapter(chapter_id)
        context = self._context_or_empty(chapter_id, chapter.title)
        return ChapterSummaryState(chapter_id=chapter_id, title=chapter.title, summary=context.summary or "")

    def save_summary(self, chapter_id: str, summary: str) -> ChapterSummaryState:
        chapter = self.chapter_service.get_chapter(chapter_id)
        context = self._context_or_empty(chapter_id, chapter.title)
        context.summary = summary
        context_path = self._context_path(chapter_id)
        context_path.parent.mkdir(parents=True, exist_ok=True)
        context_data = context.model_dump()
        context_data["chapter_id"] = chapter_id
        context_path.write_text(json.dumps(context_data, ensure_ascii=False, indent=2), encoding="utf-8")
        return ChapterSummaryState(chapter_id=chapter_id, title=chapter.title, summary=summary)

    def _collect_draft_data(self, chapter_id: str) -> tuple[dict[str, Any], list[int]]:
        chapter = self.chapter_service.get_chapter(chapter_id)
        visual_payload = self._visual_payload(chapter_id)
        visual_by_page = {page["page"]: page for page in visual_payload.get("pages", [])}
        project_title = project_title_for_chapter(chapter.title)
        identities = self.identity_service.get(project_title).identities
        bank = [{"id": identity.id, "name": identity.name} for identity in identities]

        missing_ocr_pages: list[int] = []
        missing_visual_pages: list[int] = []
        pages_payload: list[dict[str, Any]] = []
        for page in chapter.pages:
            ocr_data = text_ocr_store.load_page(self.settings.RESULTS_DIR, chapter_id, page.page_number)
            if ocr_data is None or not ocr_data.reviewed or any(
                not box.excluded and not box.ocr_done for box in (ocr_data.boxes if ocr_data else [])
            ):
                missing_ocr_pages.append(page.page_number)
            dialogue = []
            if ocr_data:
                for box in sorted(ocr_data.boxes, key=lambda item: (item.bbox[0], item.bbox[1])):
                    if box.excluded or not box.text.strip():
                        continue
                    dialogue.append({
                        "speaker": box.speaker_name or box.speaker_id or "Narator",
                        "delivery": "thought" if box.utterance == "thought" else "spoken",
                        "text": box.text.strip(),
                    })

            visual = visual_by_page.get(page.page_number)
            visual_context = None
            if visual:
                visual_context = {
                    key: visual[key]
                    for key in ("characters", "scene", "visual_summary")
                    if visual.get(key)
                }
            if not visual_context:
                missing_visual_pages.append(page.page_number)
            pages_payload.append({
                "page": page.page_number,
                "dialogue": dialogue,
                "visual_context": visual_context,
            })

        if missing_ocr_pages:
            raise ChapterSummaryPrerequisiteError(
                "Selesaikan dan simpan OCR di semua halaman chapter sebelum membuat draf ringkasan.",
                missing_ocr_pages,
            )

        payload = {
            "title": chapter.title,
            "character_bank": bank,
            "pages_in_reading_order": pages_payload,
        }
        return payload, missing_visual_pages

    async def draft_summary(self, chapter_id: str) -> ChapterSummaryDraft:
        chapter = self.chapter_service.get_chapter(chapter_id)
        payload, missing_visual_pages = self._collect_draft_data(chapter_id)
        system = (
            "Anda membantu penulis memahami konteks satu chapter manhwa. "
            "Tulis ringkasan cerita dalam bahasa Indonesia sebagai paragraf yang runtut. "
            "Gunakan seluruh halaman chapter dalam urutan baca, gabungkan dialog dan konteks visual, "
            "jelaskan sebab-akibat yang benar-benar didukung sumber, dan pertahankan nama karakter dari bank. "
            "Jangan menulis naskah, menambah kejadian atau motivasi yang tidak didukung, atau mengarang "
            "bagian yang tidak tersedia. Keluarkan hanya paragraf ringkasan tanpa judul atau format JSON."
        )
        prompt = (
            f"Buat satu ringkasan menyeluruh untuk chapter '{chapter.title}'. "
            "Data ini mencakup semua halaman dalam chapter; jangan membuat ringkasan per halaman.\n\n"
            f"{json.dumps(payload, ensure_ascii=False)}"
        )
        try:
            response = await self._ollama().generate(
                prompt=prompt,
                system=system,
                model=self.settings.CHAPTER_SUMMARY_MODEL,
                options={"temperature": 0.2},
            )
        except Exception as exc:
            logger.exception("Chapter summary draft failed for %s", chapter_id)
            raise RuntimeError(f"Gagal membuat draf dengan Ollama ({self.settings.CHAPTER_SUMMARY_MODEL}): {exc}") from exc
        draft = str(response.get("response") or "").strip()
        if not draft:
            raise RuntimeError("Model Ollama mengembalikan draf ringkasan kosong.")
        return ChapterSummaryDraft(summary=draft, missing_visual_pages=missing_visual_pages)
