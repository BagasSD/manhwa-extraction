"""Script analysis and speech generation models."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field


class ScriptStyle(BaseModel):
    tone: str
    pacing: str
    narrator_style: str


class ScriptScene(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    mood: str
    description: str


class ScriptSegment(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    order: int = Field(ge=1)
    scene_id: str
    start_offset: int = Field(ge=0)
    end_offset: int = Field(gt=0)
    text: str
    mood: str
    pace: str
    energy: float = Field(ge=0, le=1)
    emphasis: list[str] = Field(default_factory=list)
    tts_instruction: str
    estimated_duration_sec: float = Field(gt=0)
    voice: str | None = None
    tts_status: Literal["pending", "processing", "completed", "failed"] = "pending"
    tts_error: str | None = None
    audio_file: str | None = None
    duration_sec: float | None = Field(default=None, gt=0)


class ScriptAnalysis(BaseModel):
    overall_style: ScriptStyle
    scenes: list[ScriptScene]
    segments: list[ScriptSegment]


class TTSJob(BaseModel):
    id: str
    status: Literal["pending", "running", "completed", "failed"]
    segment_ids: list[str]
    total_segments: int
    completed_segments: int = 0
    failed_segments: int = 0
    current_segment_id: str | None = None
    message: str | None = None
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    completed_at: str | None = None


class ScriptDocument(BaseModel):
    id: str
    project_id: str
    project_title: str
    content: str
    content_version: int = 1
    analysis_version: int = 0
    status: Literal["draft", "analyzing", "analyzed", "analysis_failed"] = "draft"
    overall_style: ScriptStyle | None = None
    scenes: list[ScriptScene] = Field(default_factory=list)
    segments: list[ScriptSegment] = Field(default_factory=list)
    tts_job: TTSJob | None = None
    error: str | None = None
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class ScriptCreateRequest(BaseModel):
    project_title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=1_000_000)


class ScriptUpdateRequest(BaseModel):
    content: str = Field(min_length=1, max_length=1_000_000)


class ScriptSegmentUpdateRequest(BaseModel):
    mood: str | None = None
    pace: str | None = None
    energy: float | None = Field(default=None, ge=0, le=1)
    emphasis: list[str] | None = None
    tts_instruction: str | None = None
    voice: str | None = None
