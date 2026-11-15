from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi import Request
from fastapi.responses import JSONResponse

from app.api.routes import benchmark, chapters, character_identities, export, extraction, health, multi_extract, pages, panels, scripts, text_ocr
from app.core.config import get_settings
from app.services.chapter_service import ChapterNotFoundError
from app.services.gemini_provider import GeminiError, GeminiNotConfiguredError
from app.services.script_service import (
    ScriptConflictError,
    ScriptNotFoundError,
    ScriptService,
    ScriptServiceError,
    ScriptValidationError,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ensure data directories exist on startup so persistence and exports
    # can rely on them being present.
    settings = get_settings()
    for path in (settings.CHAPTERS_DIR, settings.RESULTS_DIR, settings.EXPORTS_DIR, settings.EXTRACTED_IMAGE_DIR):
        path.mkdir(parents=True, exist_ok=True)
    script_service = ScriptService(settings=settings)
    app.state.script_service = script_service
    await script_service.resume_pending_jobs()
    try:
        yield
    finally:
        await script_service.close()


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(title=settings.APP_NAME, lifespan=lifespan)

    @app.exception_handler(ScriptNotFoundError)
    async def script_not_found_handler(_: Request, exc: ScriptNotFoundError) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": str(exc)})

    @app.exception_handler(ChapterNotFoundError)
    async def chapter_not_found_handler(_: Request, exc: ChapterNotFoundError) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": str(exc)})

    @app.exception_handler(ScriptConflictError)
    async def script_conflict_handler(_: Request, exc: ScriptConflictError) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": str(exc)})

    @app.exception_handler(ScriptValidationError)
    async def script_validation_handler(_: Request, exc: ScriptValidationError) -> JSONResponse:
        return JSONResponse(status_code=422, content={"detail": str(exc)})

    @app.exception_handler(GeminiNotConfiguredError)
    async def gemini_config_handler(_: Request, exc: GeminiNotConfiguredError) -> JSONResponse:
        return JSONResponse(status_code=503, content={"detail": str(exc)})

    @app.exception_handler(GeminiError)
    async def gemini_error_handler(_: Request, exc: GeminiError) -> JSONResponse:
        return JSONResponse(status_code=502, content={"detail": str(exc)})

    @app.exception_handler(ScriptServiceError)
    async def script_error_handler(_: Request, exc: ScriptServiceError) -> JSONResponse:
        return JSONResponse(status_code=500, content={"detail": str(exc)})

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(health.router)
    app.include_router(chapters.router)
    app.include_router(pages.router)
    app.include_router(extraction.router)
    app.include_router(multi_extract.router)
    app.include_router(export.router)
    app.include_router(benchmark.router)
    app.include_router(panels.router)
    app.include_router(text_ocr.router)
    app.include_router(text_ocr.export_router)
    app.include_router(scripts.router)
    app.include_router(character_identities.router)

    return app


app = create_app()
