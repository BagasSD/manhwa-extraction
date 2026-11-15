"""Filesystem persistence, source validation, and recoverable TTS queue."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import math
import re
import uuid
import wave
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.core.config import Settings, get_settings
from app.models.script import (
    ScriptAnalysis,
    ScriptDocument,
    ScriptSegment,
    ScriptSegmentUpdateRequest,
    TTSJob,
)
from app.services.gemini_provider import GeminiProvider

logger = logging.getLogger(__name__)
_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")


class ScriptServiceError(Exception):
    """Base script feature error."""


class ScriptNotFoundError(ScriptServiceError):
    pass


class ScriptConflictError(ScriptServiceError):
    pass


class ScriptValidationError(ScriptServiceError):
    pass


class ScriptService:
    def __init__(
        self,
        settings: Settings | None = None,
        *,
        gemini: GeminiProvider | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.gemini = gemini or GeminiProvider(settings=self.settings)
        self._owns_gemini = gemini is None
        self._lock = asyncio.Lock()
        self._busy_scripts: set[tuple[str, str]] = set()
        self._queue: asyncio.Queue[tuple[str, str, str]] = asyncio.Queue()
        self._worker_task: asyncio.Task[None] | None = None

    async def close(self) -> None:
        if self._worker_task and not self._worker_task.done():
            self._worker_task.cancel()
            try:
                await self._worker_task
            except asyncio.CancelledError:
                pass
        if self._owns_gemini:
            await self.gemini.close()

    def _project_dir(self, project_id: str) -> Path:
        if not _SAFE_ID.fullmatch(project_id):
            raise ScriptNotFoundError(f"Project '{project_id}' was not found")
        return self.settings.RESULTS_DIR / "_projects" / project_id / "scripts"

    def _script_dir(self, project_id: str, script_id: str) -> Path:
        if not _SAFE_ID.fullmatch(script_id):
            raise ScriptNotFoundError(f"Script '{script_id}' was not found")
        return self._project_dir(project_id) / script_id

    def _script_file(self, project_id: str, script_id: str) -> Path:
        return self._script_dir(project_id, script_id) / "script.json"

    def _save(self, script: ScriptDocument) -> None:
        script.updated_at = datetime.now(timezone.utc).isoformat()
        path = self._script_file(script.project_id, script.id)
        path.parent.mkdir(parents=True, exist_ok=True)
        temp_path = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
        temp_path.write_text(script.model_dump_json(indent=2), encoding="utf-8")
        temp_path.replace(path)

    def _load(self, project_id: str, script_id: str) -> ScriptDocument:
        path = self._script_file(project_id, script_id)
        if not path.is_file():
            raise ScriptNotFoundError(f"Script '{script_id}' was not found in project '{project_id}'")
        try:
            script = ScriptDocument.model_validate_json(path.read_text(encoding="utf-8"))
        except Exception as exc:
            raise ScriptServiceError(f"Could not read script '{script_id}': {exc}") from exc
        if script.id != script_id or script.project_id != project_id:
            raise ScriptNotFoundError(f"Script '{script_id}' was not found in project '{project_id}'")
        return script

    def list_scripts(self, project_id: str) -> list[ScriptDocument]:
        path = self._project_dir(project_id)
        if not path.is_dir():
            return []
        scripts: list[ScriptDocument] = []
        for script_file in path.glob("*/script.json"):
            try:
                scripts.append(ScriptDocument.model_validate_json(script_file.read_text(encoding="utf-8")))
            except Exception as exc:
                logger.warning("Skipping unreadable script manifest %s: %s", script_file, exc)
        return sorted(scripts, key=lambda item: item.created_at, reverse=True)

    def create_script(self, project_id: str, project_title: str, content: str) -> ScriptDocument:
        if not content.strip():
            raise ScriptValidationError("Final script cannot be empty or whitespace only")
        if not project_title.strip():
            raise ScriptValidationError("Project title cannot be empty")
        script = ScriptDocument(id=str(uuid.uuid4()), project_id=project_id, project_title=project_title.strip(), content=content)
        self._save(script)
        return script

    def get_script(self, project_id: str, script_id: str) -> ScriptDocument:
        return self._load(project_id, script_id)

    async def update_script(self, project_id: str, script_id: str, content: str) -> ScriptDocument:
        key = (project_id, script_id)
        async with self._lock:
            if key in self._busy_scripts:
                raise ScriptConflictError("Wait for current script analysis or TTS job to finish before editing the script")
            script = self._load(project_id, script_id)
            if not content.strip():
                raise ScriptValidationError("Final script cannot be empty or whitespace only")
            if content != script.content:
                script.content = content
                script.content_version += 1
                script.status = "draft"
                script.overall_style = None
                script.scenes = []
                script.segments = []
                script.tts_job = None
                script.error = None
                self._save(script)
            return script

    @staticmethod
    def _candidate_text(response: dict[str, Any]) -> str:
        try:
            parts = response["candidates"][0]["content"]["parts"]
            return "".join(part.get("text", "") for part in parts if isinstance(part.get("text"), str))
        except (KeyError, IndexError, TypeError) as exc:
            raise ScriptValidationError("Gemini analysis response did not contain structured text") from exc

    @staticmethod
    def _validate_analysis(source: str, output: ScriptAnalysis) -> list[ScriptSegment]:
        if not output.segments:
            raise ScriptValidationError("Gemini analysis returned no segments")
        scenes_by_id = {scene.id: scene for scene in output.scenes}
        if len(scenes_by_id) != len(output.scenes):
            raise ScriptValidationError("Analysis contains duplicate scene IDs")
        ordered = sorted(output.segments, key=lambda segment: segment.order)
        if len({segment.id for segment in ordered}) != len(ordered):
            raise ScriptValidationError("Analysis contains duplicate segment IDs")

        cursor = 0
        for expected_order, segment in enumerate(ordered, start=1):
            if not _SAFE_ID.fullmatch(segment.id) or not _SAFE_ID.fullmatch(segment.scene_id):
                raise ScriptValidationError("Scene and segment IDs may only contain letters, digits, '_' and '-'")
            if segment.order != expected_order:
                raise ScriptValidationError("Segment order must be continuous starting at 1")
            if segment.start_offset != cursor or segment.end_offset <= segment.start_offset:
                raise ScriptValidationError("Segments must cover the source exactly with no gaps or overlaps")
            if segment.end_offset > len(source):
                raise ScriptValidationError("Segment offset is outside the final script")
            if segment.scene_id not in scenes_by_id:
                raise ScriptValidationError(f"Segment '{segment.id}' references missing scene '{segment.scene_id}'")
            exact_text = source[segment.start_offset:segment.end_offset]
            if not exact_text.strip():
                raise ScriptValidationError(f"Segment '{segment.id}' contains no readable text")
            segment.text = exact_text
            segment.tts_status = "pending"
            segment.tts_error = None
            segment.audio_file = None
            segment.duration_sec = None
            cursor = segment.end_offset

        if cursor != len(source):
            raise ScriptValidationError("Segments do not cover the complete final script")
        return ordered

    async def analyze_script(self, project_id: str, script_id: str) -> ScriptDocument:
        key = (project_id, script_id)
        async with self._lock:
            if key in self._busy_scripts:
                raise ScriptConflictError("This script already has an active analysis or TTS job")
            script = self._load(project_id, script_id)
            if script.tts_job and script.tts_job.status in ("pending", "running"):
                raise ScriptConflictError("Wait for the current TTS job to finish before reanalyzing")
            self._busy_scripts.add(key)
            script.status = "analyzing"
            script.error = None
            self._save(script)

        try:
            response = await self.gemini.analyze_script(script.content)
            try:
                parsed = ScriptAnalysis.model_validate_json(self._candidate_text(response))
            except Exception as exc:
                raise ScriptValidationError(f"Gemini analysis did not match the required schema: {exc}") from exc
            segments = self._validate_analysis(script.content, parsed)
            async with self._lock:
                script = self._load(project_id, script_id)
                script.overall_style = parsed.overall_style
                script.scenes = parsed.scenes
                script.segments = segments
                script.analysis_version += 1
                script.status = "analyzed"
                script.error = None
                script.tts_job = None
                self._save(script)
                return script
        except Exception as exc:
            async with self._lock:
                script = self._load(project_id, script_id)
                script.status = "analysis_failed"
                script.error = str(exc)
                self._save(script)
            raise
        finally:
            async with self._lock:
                self._busy_scripts.discard(key)

    async def update_segment(
        self,
        project_id: str,
        script_id: str,
        segment_id: str,
        payload: ScriptSegmentUpdateRequest,
    ) -> ScriptDocument:
        key = (project_id, script_id)
        async with self._lock:
            if key in self._busy_scripts:
                raise ScriptConflictError("Wait for the active TTS job before editing segment instructions")
            script = self._load(project_id, script_id)
            if script.status != "analyzed":
                raise ScriptConflictError("Analyze the final script before editing TTS segment settings")
            segment = next((item for item in script.segments if item.id == segment_id), None)
            if segment is None:
                raise ScriptNotFoundError(f"Segment '{segment_id}' was not found")
            updates = payload.model_dump(exclude_unset=True)
            nullable_fields = {"voice"}
            for field, value in updates.items():
                if value is None and field not in nullable_fields:
                    raise ScriptValidationError(f"'{field}' cannot be null")
            changed = False
            for field, value in updates.items():
                if getattr(segment, field) != value:
                    setattr(segment, field, value)
                    changed = True
            if changed:
                segment.tts_status = "pending"
                segment.tts_error = None
                segment.audio_file = None
                segment.duration_sec = None
                script.tts_job = None
                self._save(script)
            return script

    def _queue_worker(self) -> None:
        if self._worker_task is None or self._worker_task.done():
            self._worker_task = asyncio.create_task(self._run_queue())

    async def queue_tts(self, project_id: str, script_id: str, segment_id: str | None = None) -> ScriptDocument:
        key = (project_id, script_id)
        async with self._lock:
            if key in self._busy_scripts:
                raise ScriptConflictError("This script already has an active analysis or TTS job")
            script = self._load(project_id, script_id)
            if script.status != "analyzed":
                raise ScriptConflictError("Analyze the final script before generating TTS")
            selected = [segment for segment in script.segments if segment_id is None or segment.id == segment_id]
            if segment_id and not selected:
                raise ScriptNotFoundError(f"Segment '{segment_id}' was not found")
            if script.tts_job and script.tts_job.status in ("pending", "running"):
                raise ScriptConflictError("A TTS job is already active for this script")
            if segment_id is None:
                selected = [
                    segment for segment in selected
                    if segment.tts_status != "completed" or not segment.audio_file
                ]
            if not selected:
                raise ScriptConflictError("There are no pending segments to generate. Regenerate a segment individually.")

            job = TTSJob(
                id=str(uuid.uuid4()),
                status="pending",
                segment_ids=[segment.id for segment in selected],
                total_segments=len(selected),
                message="Queued for Gemini TTS",
            )
            script.tts_job = job
            for segment in selected:
                segment.tts_status = "pending"
                segment.tts_error = None
                segment.audio_file = None
                segment.duration_sec = None
            self._save(script)
            self._busy_scripts.add(key)
            for segment in selected:
                self._queue.put_nowait((project_id, script_id, segment.id))
            self._queue_worker()
            return script

    async def _run_queue(self) -> None:
        while True:
            project_id, script_id, segment_id = await self._queue.get()
            key = (project_id, script_id)
            try:
                await self._synthesize_segment(project_id, script_id, segment_id)
            except Exception as exc:
                logger.exception("Unexpected script TTS worker error for %s/%s: %s", script_id, segment_id, exc)
                async with self._lock:
                    try:
                        script = self._load(project_id, script_id)
                        segment = next((item for item in script.segments if item.id == segment_id), None)
                        if segment:
                            segment.tts_status = "failed"
                            segment.tts_error = str(exc)
                        self._update_job(script)
                        self._save(script)
                    except Exception:
                        logger.exception("Could not persist failed TTS state for %s", script_id)
            finally:
                self._queue.task_done()
                async with self._lock:
                    script = None
                    try:
                        script = self._load(project_id, script_id)
                    except ScriptServiceError:
                        pass
                    if script is None or not script.tts_job or script.tts_job.status not in ("pending", "running"):
                        self._busy_scripts.discard(key)

    def _update_job(self, script: ScriptDocument) -> None:
        job = script.tts_job
        if job is None:
            return
        selected = [segment for segment in script.segments if segment.id in job.segment_ids]
        job.completed_segments = sum(1 for segment in selected if segment.tts_status == "completed")
        job.failed_segments = sum(1 for segment in selected if segment.tts_status == "failed")
        active = next((segment.id for segment in selected if segment.tts_status == "processing"), None)
        job.current_segment_id = active
        if active:
            job.status = "running"
            job.message = f"Generating segment {job.completed_segments + job.failed_segments + 1}/{job.total_segments}"
        elif job.completed_segments + job.failed_segments >= job.total_segments:
            job.status = "failed" if job.failed_segments else "completed"
            job.message = (
                f"TTS finished: {job.completed_segments} completed, {job.failed_segments} failed"
            )
            job.completed_at = datetime.now(timezone.utc).isoformat()
        else:
            job.status = "pending"

    @staticmethod
    def _wav_duration(audio: bytes) -> float:
        try:
            with wave.open(io.BytesIO(audio), "rb") as wav_file:
                rate = wav_file.getframerate()
                frames = wav_file.getnframes()
                duration = frames / rate if rate else 0
                if not rate or not frames or not math.isfinite(duration):
                    raise wave.Error("WAV has invalid frame rate or duration")
                return duration
        except (wave.Error, EOFError) as exc:
            raise ScriptValidationError(f"Gemini TTS did not return a valid WAV file: {exc}") from exc

    async def _synthesize_segment(self, project_id: str, script_id: str, segment_id: str) -> None:
        async with self._lock:
            script = self._load(project_id, script_id)
            segment = next((item for item in script.segments if item.id == segment_id), None)
            if segment is None or script.tts_job is None:
                return
            segment.tts_status = "processing"
            segment.tts_error = None
            self._update_job(script)
            self._save(script)
            text = segment.text
            instruction = segment.tts_instruction
            voice = segment.voice
            version = script.content_version

        try:
            audio = await self.gemini.synthesize(text, instruction=instruction, voice=voice)
            duration = self._wav_duration(audio)
            filename = f"v{version}-{segment_id}.wav"
            audio_dir = self._script_dir(project_id, script_id) / "audio"
            audio_dir.mkdir(parents=True, exist_ok=True)
            audio_path = audio_dir / filename
            temp_path = audio_path.with_name(f".{audio_path.name}.{uuid.uuid4().hex}.tmp")
            temp_path.write_bytes(audio)
            temp_path.replace(audio_path)
            relative_file = f"audio/{filename}"
            error: str | None = None
        except Exception as exc:
            relative_file = None
            duration = None
            error = str(exc)

        async with self._lock:
            script = self._load(project_id, script_id)
            segment = next((item for item in script.segments if item.id == segment_id), None)
            if segment is None:
                return
            segment.tts_status = "failed" if error else "completed"
            segment.tts_error = error
            segment.audio_file = relative_file
            segment.duration_sec = duration
            self._update_job(script)
            self._save(script)

    async def resume_pending_jobs(self) -> None:
        """Recover interrupted TTS work from local JSON manifests after startup."""
        for manifest in self.settings.RESULTS_DIR.glob("_projects/*/scripts/*/script.json"):
            try:
                script = ScriptDocument.model_validate_json(manifest.read_text(encoding="utf-8"))
            except Exception as exc:
                logger.warning("Skipping invalid script manifest during TTS recovery %s: %s", manifest, exc)
                continue
            job = script.tts_job
            if script.status == "analyzing":
                script.status = "analysis_failed"
                script.error = "Analysis was interrupted by a backend restart. Retry analysis to continue."
                self._save(script)
            if not job or job.status not in ("pending", "running"):
                continue
            recovered: list[str] = []
            for segment in script.segments:
                if segment.id in job.segment_ids and segment.tts_status in ("pending", "processing"):
                    segment.tts_status = "pending"
                    segment.tts_error = None
                    recovered.append(segment.id)
            job.status = "pending"
            job.current_segment_id = None
            job.message = "Resumed after backend restart"
            job.completed_at = None
            job.total_segments = len(job.segment_ids)
            job.completed_segments = sum(
                1 for segment in script.segments
                if segment.id in job.segment_ids and segment.tts_status == "completed"
            )
            job.failed_segments = sum(
                1 for segment in script.segments
                if segment.id in job.segment_ids and segment.tts_status == "failed"
            )
            self._save(script)
            for segment_id in recovered:
                self._queue.put_nowait((script.project_id, script.id, segment_id))
                self._busy_scripts.add((script.project_id, script.id))
        if not self._queue.empty():
            self._queue_worker()

    def get_audio_path(self, project_id: str, script_id: str, segment_id: str) -> Path:
        script = self._load(project_id, script_id)
        segment = next((item for item in script.segments if item.id == segment_id), None)
        if not segment or not segment.audio_file or segment.tts_status != "completed":
            raise ScriptNotFoundError(f"Audio for segment '{segment_id}' was not found")
        filename = Path(segment.audio_file).name
        path = self._script_dir(project_id, script_id) / "audio" / filename
        if not path.is_file():
            raise ScriptNotFoundError(f"Audio for segment '{segment_id}' was not found")
        return path

    @staticmethod
    def _srt_timestamp(seconds: float) -> str:
        millis = round(seconds * 1000)
        hours, millis = divmod(millis, 3_600_000)
        minutes, millis = divmod(millis, 60_000)
        whole_seconds, millis = divmod(millis, 1000)
        return f"{hours:02d}:{minutes:02d}:{whole_seconds:02d},{millis:03d}"

    def create_export(self, project_id: str, script_id: str) -> Path:
        script = self._load(project_id, script_id)
        if not script.segments or any(
            segment.tts_status != "completed" or not segment.audio_file or not segment.duration_sec
            for segment in script.segments
        ):
            raise ScriptConflictError("Generate audio for every segment before exporting the script package")

        export_dir = self.settings.EXPORTS_DIR / "_projects" / project_id / "scripts"
        export_dir.mkdir(parents=True, exist_ok=True)
        destination = export_dir / f"{script_id}-v{script.content_version}.zip"
        temp_path = destination.with_name(f".{destination.name}.{uuid.uuid4().hex}.tmp")
        manifest = {
            "script_id": script.id,
            "project_id": script.project_id,
            "project_title": script.project_title,
            "content_version": script.content_version,
            "analysis_version": script.analysis_version,
            "tts_model": self.settings.GEMINI_TTS_MODEL,
            "content": script.content,
            "overall_style": script.overall_style.model_dump() if script.overall_style else None,
            "scenes": [scene.model_dump() for scene in script.scenes],
            "segments": [],
        }
        srt_lines: list[str] = []
        elapsed = 0.0
        with zipfile.ZipFile(temp_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for index, segment in enumerate(sorted(script.segments, key=lambda item: item.order), start=1):
                audio = self.get_audio_path(project_id, script_id, segment.id)
                archive.write(audio, f"audio/{index:03d}.wav")
                duration = segment.duration_sec or 0.0
                start = self._srt_timestamp(elapsed)
                elapsed += duration
                end = self._srt_timestamp(elapsed)
                srt_lines.extend([str(index), f"{start} --> {end}", segment.text, ""])
                segment_payload = segment.model_dump()
                segment_payload["audio_file"] = f"audio/{index:03d}.wav"
                manifest["segments"].append(segment_payload)
            archive.writestr("segments.json", json.dumps(manifest, indent=2, ensure_ascii=False))
            archive.writestr("subtitles.srt", "\n".join(srt_lines))
        temp_path.replace(destination)
        return destination
