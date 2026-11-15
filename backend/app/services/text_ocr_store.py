"""Filesystem persistence for OCR text boxes, kept outside page result globs."""

from __future__ import annotations

import json
from pathlib import Path
from app.schemas.text_ocr import PageTextBoxes


def page_path(results_dir: Path, chapter_id: str, page: int) -> Path:
    return results_dir / chapter_id / "text-ocr" / f"page-{page:03d}.boxes.json"


def load_page(results_dir: Path, chapter_id: str, page: int) -> PageTextBoxes | None:
    path = page_path(results_dir, chapter_id, page)
    if not path.is_file():
        return None
    try:
        return PageTextBoxes.model_validate_json(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def save_page(results_dir: Path, chapter_id: str, data: PageTextBoxes) -> None:
    path = page_path(results_dir, chapter_id, data.page)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data.model_dump(), indent=2, ensure_ascii=False), encoding="utf-8")
