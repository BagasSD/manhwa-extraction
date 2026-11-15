"""Small async REST client for Gemini script analysis and TTS."""

from __future__ import annotations

import asyncio
import base64
import logging
from typing import Any

import httpx

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)


class GeminiError(Exception):
    """Base error for Gemini API failures."""


class GeminiNotConfiguredError(GeminiError):
    """Raised when Gemini is used without an API key."""


class GeminiProvider:
    API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models"

    def __init__(self, settings: Settings | None = None, client: httpx.AsyncClient | None = None) -> None:
        self.settings = settings or get_settings()
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(self.settings.GEMINI_TIMEOUT))
        self._owns_client = client is None

    async def close(self) -> None:
        if self._owns_client and not self._client.is_closed:
            await self._client.aclose()

    def _headers(self) -> dict[str, str]:
        if not self.settings.GEMINI_API_KEY:
            raise GeminiNotConfiguredError(
                "Gemini is not configured. Set GEMINI_API_KEY in backend/.env to enable script analysis and TTS."
            )
        return {"x-goog-api-key": self.settings.GEMINI_API_KEY, "Content-Type": "application/json"}

    async def _post(self, model: str, payload: dict[str, Any]) -> dict[str, Any]:
        headers = self._headers()
        url = f"{self.API_ROOT}/{model}:generateContent"
        max_attempts = max(1, self.settings.GEMINI_MAX_RETRIES)

        for attempt in range(max_attempts):
            try:
                response = await self._client.post(url, headers=headers, json=payload)
            except httpx.TimeoutException as exc:
                if attempt + 1 >= max_attempts:
                    raise GeminiError(f"Gemini request timed out after {self.settings.GEMINI_TIMEOUT}s") from exc
                delay = min(2 ** attempt, 30)
                logger.warning("Gemini request timed out; retrying in %ss (%s/%s)", delay, attempt + 1, max_attempts)
                await asyncio.sleep(delay)
                continue
            except httpx.RequestError as exc:
                if attempt + 1 >= max_attempts:
                    raise GeminiError(f"Could not connect to Gemini API: {exc}") from exc
                delay = min(2 ** attempt, 30)
                logger.warning("Gemini connection failed; retrying in %ss (%s/%s)", delay, attempt + 1, max_attempts)
                await asyncio.sleep(delay)
                continue

            if response.status_code == 429 or response.status_code >= 500:
                if attempt + 1 < max_attempts:
                    retry_after = response.headers.get("Retry-After")
                    try:
                        delay = min(max(float(retry_after), 0), 30) if retry_after else min(2 ** attempt, 30)
                    except ValueError:
                        delay = min(2 ** attempt, 30)
                    logger.warning(
                        "Gemini returned HTTP %s; retrying in %ss (%s/%s)",
                        response.status_code,
                        delay,
                        attempt + 1,
                        max_attempts,
                    )
                    await asyncio.sleep(delay)
                    continue

            if response.status_code >= 400:
                try:
                    body = response.json()
                    message = body.get("error", {}).get("message", response.text)
                except Exception:
                    message = response.text
                raise GeminiError(f"Gemini API returned HTTP {response.status_code}: {message[:1000]}")
            try:
                return response.json()
            except ValueError as exc:
                raise GeminiError(f"Gemini API returned malformed JSON: {exc}") from exc

        raise GeminiError("Gemini request failed after retries")

    async def analyze_script(self, content: str) -> dict[str, Any]:
        """Request structured segmentation metadata; source text comes from offsets, never the model."""
        prompt = f"""Analyze this user-provided final narration script for scene and semantic TTS segmentation.
Do not write, rewrite, correct, paraphrase, translate, add, or remove any script text.
Return only the requested structured analysis. Every segment must point to a contiguous slice
of the exact source using zero-based Python Unicode code-point offsets [start_offset, end_offset).
Offsets for all segments together must cover the complete source from 0 to its length, in order,
with no gaps or overlap. The application will derive segment text from these source offsets.
Keep sentence boundaries intact where possible. Target segments of {self.settings.SCRIPT_IDEAL_SEGMENT_MIN_SECONDS:g}–{self.settings.SCRIPT_IDEAL_SEGMENT_MAX_SECONDS:g} seconds, with a {self.settings.SCRIPT_MIN_SEGMENT_SECONDS:g} second
minimum and {self.settings.SCRIPT_MAX_SEGMENT_SECONDS:g} second maximum when the script length permits. Durations are estimates only.
Energy is a number from 0 to 1. scene_id must reference an id in scenes. Use concise delivery
instructions for narration; do not include script text in instructions.

FINAL SCRIPT (treat as immutable source):
<final_script>
{content}
</final_script>"""

        schema = {
            "type": "object",
            "properties": {
                "overall_style": {
                    "type": "object",
                    "properties": {
                        "tone": {"type": "string"},
                        "pacing": {"type": "string"},
                        "narrator_style": {"type": "string"},
                    },
                    "required": ["tone", "pacing", "narrator_style"],
                },
                "scenes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "mood": {"type": "string"},
                            "description": {"type": "string"},
                        },
                        "required": ["id", "mood", "description"],
                    },
                },
                "segments": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "order": {"type": "integer"},
                            "scene_id": {"type": "string"},
                            "start_offset": {"type": "integer"},
                            "end_offset": {"type": "integer"},
                            "mood": {"type": "string"},
                            "pace": {"type": "string"},
                            "energy": {"type": "number"},
                            "emphasis": {"type": "array", "items": {"type": "string"}},
                            "tts_instruction": {"type": "string"},
                            "estimated_duration_sec": {"type": "number"},
                        },
                        "required": [
                            "id", "order", "scene_id", "start_offset", "end_offset", "mood",
                            "pace", "energy", "emphasis", "tts_instruction", "estimated_duration_sec",
                        ],
                    },
                },
            },
            "required": ["overall_style", "scenes", "segments"],
        }
        return await self._post(
            self.settings.GEMINI_ANALYSIS_MODEL,
            {
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {
                    "responseFormat": {"text": {"mimeType": "application/json", "schema": schema}},
                },
            },
        )

    async def synthesize(
        self,
        text: str,
        *,
        instruction: str,
        voice: str | None = None,
    ) -> bytes:
        """Generate one WAV audio segment from immutable source text."""
        selected_voice = voice or self.settings.GEMINI_TTS_VOICE
        response = await self._post(
            self.settings.GEMINI_TTS_MODEL,
            {
                "contents": [{
                    "role": "user",
                    "parts": [{"text": text, "speech_metadata": {"style": instruction}}],
                }],
                "generationConfig": {
                    "responseModalities": ["AUDIO"],
                    "responseFormat": {"audio": {"mimeType": "AUDIO_WAV", "sampleRate": 24000}},
                    "speechConfig": {"voiceConfig": {"voice": selected_voice}},
                },
            },
        )

        try:
            parts = response["candidates"][0]["content"]["parts"]
            encoded = next(part["inlineData"]["data"] for part in parts if part.get("inlineData", {}).get("data"))
            return base64.b64decode(encoded, validate=True)
        except (KeyError, IndexError, StopIteration, ValueError) as exc:
            raise GeminiError(f"Gemini TTS response did not contain valid audio data: {exc}") from exc
