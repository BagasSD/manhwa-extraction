"""Persistent title-level links between OCR character IDs and named identities."""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from pathlib import Path

from app.core.config import Settings, get_settings
from app.schemas.character import CharacterIdentity, CharacterIdentityList, CharacterIdentityMember
from app.services.chapter_service import ChapterService


def project_title_for_chapter(title: str) -> str:
    return re.sub(r"\s*(?:[-–—]\s*)?(?:(?:chapter|ch\.?)\s*)?#?\d+\s*$", "", title, flags=re.I).strip() or title


class CharacterIdentityError(ValueError):
    pass


class CharacterIdentityService:
    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.chapter_service = ChapterService(self.settings)

    def _identity_path(self, title: str) -> Path:
        normalized = unicodedata.normalize("NFKD", title)
        normalized = "".join(ch for ch in normalized if not unicodedata.combining(ch)).lower()
        slug = re.sub(r"[^a-z0-9]+", "-", normalized).strip("-")[:64] or "project"
        digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:12]
        return self.settings.RESULTS_DIR / "_project_identities" / f"{slug}-{digest}.json"

    def _validate_title_membership(self, title: str) -> set[str]:
        matching = {
            chapter.id
            for chapter in self.chapter_service.list_chapters()
            if project_title_for_chapter(chapter.title).casefold() == title.strip().casefold()
        }
        if not matching:
            raise CharacterIdentityError(f"No chapters found for project '{title}'.")
        return matching

    def get(self, title: str) -> CharacterIdentityList:
        self._validate_title_membership(title)
        path = self._identity_path(title)
        if not path.is_file():
            return CharacterIdentityList()
        try:
            return CharacterIdentityList.model_validate(json.loads(path.read_text(encoding="utf-8")))
        except Exception as exc:
            raise CharacterIdentityError(f"Could not read character identities: {exc}") from exc

    def save(self, title: str, payload: CharacterIdentityList) -> CharacterIdentityList:
        chapter_ids = self._validate_title_membership(title)
        seen_identity_ids: set[str] = set()
        seen_members: set[tuple[str, str]] = set()
        for identity in payload.identities:
            identity.name = identity.name.strip()
            if not identity.name:
                raise CharacterIdentityError("Identity names cannot be empty.")
            if identity.id in seen_identity_ids:
                raise CharacterIdentityError(f"Duplicate identity ID '{identity.id}'.")
            seen_identity_ids.add(identity.id)
            for member in identity.members:
                key = (member.chapter_id, member.character_id)
                if not member.character_id.strip():
                    raise CharacterIdentityError("Character IDs cannot be empty.")
                if member.chapter_id not in chapter_ids:
                    raise CharacterIdentityError("Character identity members must belong to this project.")
                if key in seen_members:
                    raise CharacterIdentityError(f"Character '{member.character_id}' is assigned more than once.")
                seen_members.add(key)

        seen_overrides: set[tuple[str, int, str]] = set()
        for override in payload.page_overrides:
            key = (override.chapter_id, override.page_number, override.character_id)
            if override.chapter_id not in chapter_ids:
                raise CharacterIdentityError("Character identity page overrides must belong to this project.")
            if key in seen_overrides:
                raise CharacterIdentityError("A character can only have one identity override per page.")
            if override.identity_id is not None and override.identity_id not in seen_identity_ids:
                raise CharacterIdentityError(f"Unknown identity ID '{override.identity_id}'.")
            chapter = self.chapter_service.get_chapter(override.chapter_id)
            if not any(page.page_number == override.page_number for page in chapter.pages):
                raise CharacterIdentityError(f"Page {override.page_number} does not exist in chapter '{override.chapter_id}'.")
            seen_overrides.add(key)

        path = self._identity_path(title)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(payload.model_dump_json(indent=2), encoding="utf-8")
        return payload

    def remove_page_overrides(self, title: str, chapter_id: str, page_number: int) -> None:
        """Drop page-specific links when their page is deleted."""
        path = self._identity_path(title)
        if not path.is_file():
            return
        try:
            data = CharacterIdentityList.model_validate(json.loads(path.read_text(encoding="utf-8")))
            data.page_overrides = [
                item for item in data.page_overrides
                if item.chapter_id != chapter_id or item.page_number != page_number
            ]
            path.write_text(data.model_dump_json(indent=2), encoding="utf-8")
        except Exception as exc:
            raise CharacterIdentityError(f"Could not update character identities after page deletion: {exc}") from exc
