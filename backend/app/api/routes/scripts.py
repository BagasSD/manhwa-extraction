"""Final script analysis, segment TTS, and export endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Request, status
from fastapi.responses import FileResponse

from app.models.script import ScriptCreateRequest, ScriptDocument, ScriptSegmentUpdateRequest, ScriptUpdateRequest
from app.services.script_service import ScriptService

router = APIRouter(prefix="/projects/{project_id}/scripts", tags=["scripts"])


def _service(request: Request) -> ScriptService:
    return request.app.state.script_service


@router.get("", response_model=list[ScriptDocument])
def list_scripts(project_id: str, request: Request) -> list[ScriptDocument]:
    return _service(request).list_scripts(project_id)


@router.post("", response_model=ScriptDocument, status_code=status.HTTP_201_CREATED)
def create_script(project_id: str, payload: ScriptCreateRequest, request: Request) -> ScriptDocument:
    return _service(request).create_script(project_id, payload.project_title, payload.content)


@router.get("/{script_id}", response_model=ScriptDocument)
def get_script(project_id: str, script_id: str, request: Request) -> ScriptDocument:
    return _service(request).get_script(project_id, script_id)


@router.put("/{script_id}", response_model=ScriptDocument)
async def update_script(
    project_id: str,
    script_id: str,
    payload: ScriptUpdateRequest,
    request: Request,
) -> ScriptDocument:
    return await _service(request).update_script(project_id, script_id, payload.content)


@router.post("/{script_id}/analyze", response_model=ScriptDocument)
async def analyze_script(project_id: str, script_id: str, request: Request) -> ScriptDocument:
    return await _service(request).analyze_script(project_id, script_id)


@router.patch("/{script_id}/segments/{segment_id}", response_model=ScriptDocument)
async def update_segment(
    project_id: str,
    script_id: str,
    segment_id: str,
    payload: ScriptSegmentUpdateRequest,
    request: Request,
) -> ScriptDocument:
    return await _service(request).update_segment(project_id, script_id, segment_id, payload)


@router.post("/{script_id}/tts", response_model=ScriptDocument, status_code=status.HTTP_202_ACCEPTED)
async def queue_script_tts(project_id: str, script_id: str, request: Request) -> ScriptDocument:
    return await _service(request).queue_tts(project_id, script_id)


@router.post(
    "/{script_id}/segments/{segment_id}/tts",
    response_model=ScriptDocument,
    status_code=status.HTTP_202_ACCEPTED,
)
async def queue_segment_tts(project_id: str, script_id: str, segment_id: str, request: Request) -> ScriptDocument:
    return await _service(request).queue_tts(project_id, script_id, segment_id)


@router.get("/{script_id}/segments/{segment_id}/audio")
def get_segment_audio(project_id: str, script_id: str, segment_id: str, request: Request) -> FileResponse:
    audio_path = _service(request).get_audio_path(project_id, script_id, segment_id)
    return FileResponse(audio_path, media_type="audio/wav", filename=audio_path.name)


@router.get("/{script_id}/export")
def export_script(project_id: str, script_id: str, request: Request) -> FileResponse:
    export_path = _service(request).create_export(project_id, script_id)
    return FileResponse(export_path, media_type="application/zip", filename=export_path.name)
