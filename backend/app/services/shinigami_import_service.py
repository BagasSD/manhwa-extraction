"""Import chapters and page images from the Shinigami API."""

from __future__ import annotations

import asyncio
import logging
import re
import urllib.parse
from pathlib import Path
from typing import Any

import httpx

from app.core.config import Settings, get_settings
from app.models.chapter import Chapter, ChapterCreate
from app.services.chapter_service import ChapterService

logger = logging.getLogger(__name__)
API_BASE = "https://api.shngm.io/v1/chapter"
ASSET_HOSTS = {"assets.shngm.id"}


class ShinigamiImportError(Exception):
    """Raised for invalid list URLs or unusable Shinigami API responses."""


class ShinigamiImportService:
    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.chapter_service = ChapterService(self.settings)

    @staticmethod
    def _validate_list_url(url: str) -> tuple[str, dict[str, list[str]]]:
        parsed = urllib.parse.urlparse(url.strip())
        match = re.fullmatch(r"/v1/chapter/([\w-]+)/list", parsed.path)
        if parsed.scheme != "https" or parsed.hostname != "api.shngm.io" or not match:
            raise ShinigamiImportError("Masukkan URL daftar chapter Shinigami yang valid.")
        return match.group(1), urllib.parse.parse_qs(parsed.query)

    @staticmethod
    def _unwrap(response: dict[str, Any], label: str) -> Any:
        if response.get("retcode") != 0:
            raise ShinigamiImportError(f"Shinigami gagal mengambil {label}: {response.get('message', 'API error')}")
        return response.get("data")

    @staticmethod
    def _extract_chapters(data: Any) -> list[dict[str, Any]]:
        if isinstance(data, list):
            return [item for item in data if isinstance(item, dict) and item.get("chapter_id")]
        if isinstance(data, dict):
            for key in ("chapters", "items", "list"):
                items = data.get(key)
                if isinstance(items, list):
                    return [item for item in items if isinstance(item, dict) and item.get("chapter_id")]
        return []

    async def import_from_url(self, url: str, title: str) -> dict[str, Any]:
        manga_id, query = self._validate_list_url(url)
        title = title.strip()
        if not title:
            raise ShinigamiImportError("Judul seri wajib diisi.")

        page_size = 100
        try:
            requested_size = int(query.get("page_size", ["24"])[0])
            if requested_size > 0:
                page_size = min(requested_size, 100)
        except ValueError:
            pass

        headers = {"User-Agent": "Mozilla/5.0", "Accept": "application/json"}
        async with httpx.AsyncClient(headers=headers, timeout=httpx.Timeout(60.0), follow_redirects=True) as client:
            chapters: list[dict[str, Any]] = []
            page = max(1, int(query.get("page", ["1"])[0]))
            while True:
                params = {key: values[-1] for key, values in query.items() if key not in {"page", "page_size"}}
                params.update({"page": str(page), "page_size": str(page_size), "sort_by": "chapter_number", "sort_order": "asc"})
                response = await client.get(f"{API_BASE}/{manga_id}/list", params=params)
                response.raise_for_status()
                items = self._extract_chapters(self._unwrap(response.json(), "daftar chapter"))
                chapters.extend(items)
                if len(items) < page_size:
                    break
                page += 1
            if not chapters:
                raise ShinigamiImportError("Daftar Shinigami tidak berisi chapter.")

            chapters.sort(key=lambda item: (float(item.get("chapter_number", 0) or 0), str(item.get("chapter_id", ""))))
            imported: list[Chapter] = []
            failed: list[dict[str, str]] = []
            for item in chapters:
                chapter_id = str(item["chapter_id"])
                number = item.get("chapter_number", "?")
                display_title = f"{title} - Chapter {number}"
                try:
                    chapter_number_slug = ChapterService.slugify(str(number))
                    local_id = f"shinigami-chapter-{chapter_number_slug}-{chapter_id}"
                    existing_metadata = self.settings.CHAPTERS_DIR / f"{local_id}.json"
                    if existing_metadata.is_file():
                        imported.append(self.chapter_service.get_chapter(local_id))
                        continue
                    detail_response = await client.get(f"{API_BASE}/detail/{chapter_id}")
                    detail_response.raise_for_status()
                    detail = self._unwrap(detail_response.json(), f"chapter {number}")
                    image_urls = self._image_urls(detail)
                    if not image_urls:
                        raise ShinigamiImportError("Tidak ada halaman gambar pada detail chapter.")
                    dest_dir = self.settings.CHAPTERS_DIR / local_id
                    dest_dir.mkdir(parents=True, exist_ok=True)
                    await self._download_images(client, image_urls, dest_dir)
                    imported.append(self.chapter_service.create_chapter(ChapterCreate(
                        id=local_id,
                        title=display_title,
                        source_path=str(dest_dir),
                    )))
                except Exception as exc:
                    logger.exception("Failed to import Shinigami chapter %s", chapter_id)
                    failed.append({"chapter": str(number), "error": str(exc) or "Import gagal"})

            return {"imported": imported, "failed": failed, "total": len(chapters)}

    @staticmethod
    def _image_urls(detail: dict[str, Any]) -> list[str]:
        chapter = detail.get("chapter") or {}
        base_url = str(detail.get("base_url") or "").rstrip("/")
        path = str(chapter.get("path") or "").strip("/")
        files = chapter.get("data") or []
        if not isinstance(files, list):
            return []
        urls: list[str] = []
        for filename in files:
            if not isinstance(filename, str) or Path(filename).name != filename:
                continue
            url = urllib.parse.urljoin(f"{base_url}/", f"{path}/{filename}")
            parsed = urllib.parse.urlparse(url)
            if parsed.scheme == "https" and parsed.hostname in ASSET_HOSTS:
                urls.append(url)
        return urls

    async def _download_images(self, client: httpx.AsyncClient, urls: list[str], dest_dir: Path) -> None:
        semaphore = asyncio.Semaphore(5)
        errors: list[str] = []
        digits = max(3, len(str(len(urls))))

        async def fetch(index: int, url: str) -> None:
            async with semaphore:
                try:
                    response = await client.get(url, headers={"Referer": "https://manga.shinigami.asia/"})
                    response.raise_for_status()
                    if len(response.content) <= 100:
                        raise ValueError("response gambar kosong")
                    suffix = Path(urllib.parse.urlparse(url).path).suffix.lower() or ".jpg"
                    (dest_dir / f"page-{index:0{digits}d}{suffix}").write_bytes(response.content)
                except Exception as exc:
                    errors.append(f"halaman {index}: {exc}")

        await asyncio.gather(*(fetch(index, url) for index, url in enumerate(urls, 1)))
        if errors:
            raise ShinigamiImportError(f"Gagal mengunduh {len(errors)} dari {len(urls)} gambar ({errors[0]}).")
