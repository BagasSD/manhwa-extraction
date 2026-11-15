"""Reviewable text-region boxes and Tesseract output."""

from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class TextBox(BaseModel):
    id: str
    bbox: list[int] = Field(..., description="[ymin, xmin, ymax, xmax] in source image pixels")
    source: Literal["detected", "manual"] = "detected"
    speaker_id: str | None = None
    speaker_name: str | None = None
    utterance: Literal["spoken", "thought"] = "spoken"
    text: str = ""
    confidence: float | None = None
    excluded: bool = False
    ocr_done: bool = False


class PageTextBoxes(BaseModel):
    page: int
    image_width: int
    image_height: int
    reviewed: bool = False
    boxes: list[TextBox] = Field(default_factory=list)
    updated_at: str = ""


class TextBoxInput(BaseModel):
    id: str | None = None
    bbox: list[int]
    source: Literal["detected", "manual"] = "manual"
    speaker_id: str | None = None
    speaker_name: str | None = None
    utterance: Literal["spoken", "thought"] = "spoken"
    text: str = ""
    confidence: float | None = None
    excluded: bool = False
    ocr_done: bool = False


class SaveTextBoxesRequest(BaseModel):
    boxes: list[TextBoxInput] = Field(default_factory=list)


class OcrChapterRequest(BaseModel):
    pages: list[int] | None = None
    language: str = "eng+ind"


class OcrChapterStatus(BaseModel):
    chapter_id: str
    status: Literal["idle", "running", "completed", "failed"] = "idle"
    total_pages: int = 0
    processed_pages: int = 0
    processed_boxes: int = 0
    current_page: int | None = None
    message: str | None = None
    error: str | None = None


class ChapterSummaryState(BaseModel):
    chapter_id: str
    title: str
    summary: str = ""


class ChapterSummarySave(BaseModel):
    summary: str


class ChapterSummaryDraft(BaseModel):
    summary: str
    missing_visual_pages: list[int] = Field(default_factory=list)
