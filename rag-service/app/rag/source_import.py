"""Import readable text from web pages and YouTube captions."""

from __future__ import annotations

import ipaddress
import json
import re
import socket
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlparse

import httpx

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/122.0 Safari/537.36"
)
MAX_URL_BYTES = 2_000_000
MAX_TEXT_CHARS = 200_000
YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
    "www.youtu.be",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com",
}


class SourceImportError(ValueError):
    """Raised when a URL cannot be imported into readable text."""


def _hostname(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise SourceImportError("URL phải bắt đầu bằng http:// hoặc https://")
    return parsed.hostname.lower()


def _is_youtube(url: str) -> bool:
    host = _hostname(url)
    return host in YOUTUBE_HOSTS or host.endswith(".youtube.com")


def _ensure_public_url(url: str) -> None:
    """Block loopback/private targets to avoid SSRF from user-supplied URLs."""
    host = _hostname(url)
    if host in {"localhost", "localhost.localdomain"}:
        raise SourceImportError("Không thể nhập URL nội bộ/localhost")
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError as exc:
        raise SourceImportError(f"Không phân giải được tên miền: {host}") from exc
    for info in infos:
        address = info[4][0]
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            continue
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_unspecified
            or ip.is_reserved
        ):
            raise SourceImportError("Không thể nhập URL trỏ tới địa chỉ mạng nội bộ")


class _TextExtractor(HTMLParser):
    SKIP_TAGS = {"script", "style", "noscript", "svg", "canvas", "template", "iframe"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self._in_title = False
        self.title_parts: list[str] = []
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in self.SKIP_TAGS:
            self._skip_depth += 1
        elif tag == "title":
            self._in_title = True
        elif tag in {"p", "div", "section", "article", "br", "li", "h1", "h2", "h3", "h4", "tr"}:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif tag == "title":
            self._in_title = False
        elif tag in {"p", "div", "section", "article", "li", "h1", "h2", "h3", "h4", "tr"}:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth:
            return
        if self._in_title:
            self.title_parts.append(data)
            return
        text = data.strip()
        if text:
            self.parts.append(text + " ")


def _normalize_text(text: str) -> str:
    lines = []
    seen_recent: str | None = None
    for raw_line in text.splitlines():
        line = re.sub(r"[ \t]+", " ", raw_line).strip()
        if not line:
            continue
        if line == seen_recent:
            continue
        lines.append(line)
        seen_recent = line
    return "\n".join(lines)[:MAX_TEXT_CHARS]


def _clean_vtt(vtt: str) -> str:
    lines: list[str] = []
    for raw_line in vtt.splitlines():
        line = raw_line.strip()
        if not line or line.startswith(("WEBVTT", "Kind:", "Language:", "NOTE", "STYLE")):
            continue
        if "-->" in line or line.isdigit():
            continue
        line = re.sub(r"<[^>]+>", "", line)
        line = re.sub(r"&amp;", "&", line).replace("&nbsp;", " ")
        line = re.sub(r"\s+", " ", line).strip()
        if line:
            lines.append(line)
    return _normalize_text("\n".join(lines))


def _clean_json3(payload: str) -> str:
    try:
        data = json.loads(payload)
    except json.JSONDecodeError:
        return _clean_vtt(payload)
    lines: list[str] = []
    for event in data.get("events", []):
        segs = event.get("segs")
        if not isinstance(segs, list):
            continue
        text = "".join(str(seg.get("utf8") or "") for seg in segs if isinstance(seg, dict))
        text = re.sub(r"\s+", " ", text).strip()
        if text:
            lines.append(text)
    return _normalize_text("\n".join(lines))


def _fetch_youtube(url: str) -> dict[str, str]:
    try:
        import yt_dlp
    except ImportError as exc:  # pragma: no cover - optional dependency
        raise SourceImportError(
            "Thiếu gói yt-dlp để nhập phụ đề YouTube (pip install yt-dlp)"
        ) from exc

    options = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "writesubtitles": True,
        "writeautomaticsub": True,
        "socket_timeout": 20,
    }
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as exc:  # noqa: BLE001 - surface a friendly import error
        raise SourceImportError(f"Không đọc được video YouTube: {exc}") from exc
    if not isinstance(info, dict):
        raise SourceImportError("Không đọc được thông tin video YouTube")

    title = str(info.get("title") or "YouTube video").strip()
    tracks: dict[str, list[dict[str, object]]] = {}
    for source in (info.get("subtitles"), info.get("automatic_captions")):
        if isinstance(source, dict):
            for lang, entries in source.items():
                if isinstance(entries, list) and lang not in tracks:
                    tracks[lang] = entries
    if not tracks:
        raise SourceImportError("Video YouTube này không có phụ đề để nhập")

    preferred = ["vi", "vi-VN", "en", "en-US"]
    ordered_langs = [lang for lang in preferred if lang in tracks]
    ordered_langs += [lang for lang in tracks if lang not in ordered_langs]
    format_priority = ("json3", "vtt", "srv3", "ttml")

    for lang in ordered_langs:
        entries = tracks.get(lang) or []
        chosen = None
        for wanted in format_priority:
            for entry in entries:
                ext = str(entry.get("ext") or "").lower()
                if entry.get("url") and ext == wanted:
                    chosen = entry
                    break
            if chosen:
                break
        if chosen is None:
            for entry in entries:
                if entry.get("url"):
                    chosen = entry
                    break
        if chosen is None:
            continue
        try:
            response = httpx.get(
                str(chosen["url"]),
                headers={"User-Agent": USER_AGENT},
                timeout=30,
                follow_redirects=True,
            )
            response.raise_for_status()
        except httpx.HTTPError:
            continue
        text = _clean_json3(response.text)
        if len(text) < 20:
            continue
        return {
            "title": title,
            "text": text,
            "kind": "youtube",
            "source_url": url,
        }

    raise SourceImportError("Không tải được phụ đề của video YouTube")


def _fetch_web_page(url: str) -> dict[str, str]:
    _ensure_public_url(url)
    try:
        response = httpx.get(
            url,
            headers={"User-Agent": USER_AGENT, "Accept": "text/html,text/plain;q=0.9,*/*;q=0.5"},
            timeout=25,
            follow_redirects=True,
        )
    except httpx.HTTPError as exc:
        raise SourceImportError(f"Không tải được URL: {exc}") from exc
    if response.status_code >= 400:
        raise SourceImportError(f"Trang trả về lỗi HTTP {response.status_code}")
    _ensure_public_url(str(response.url))

    content_type = response.headers.get("content-type", "").lower()
    body = response.text[:MAX_URL_BYTES]
    if "text/plain" in content_type or "text/markdown" in content_type:
        text = _normalize_text(body)
        title = urlparse(url).hostname or "web-page"
    else:
        extractor = _TextExtractor()
        try:
            extractor.feed(body)
        except Exception:  # noqa: BLE001 - best-effort malformed HTML
            pass
        title = re.sub(r"\s+", " ", "".join(extractor.title_parts)).strip()
        if not title:
            title = urlparse(url).hostname or "web-page"
        text = _normalize_text("".join(extractor.parts))
    if len(text) < 30:
        raise SourceImportError("Trang không có đủ nội dung văn bản để nhập")
    return {
        "title": title[:200],
        "text": text,
        "kind": "url",
        "source_url": url,
    }


def extract_url_source(url: str) -> dict[str, str]:
    """Return {title, text, kind, source_url} for a web page or YouTube URL."""
    candidate = (url or "").strip()
    if not candidate:
        raise SourceImportError("URL không được để trống")
    if _is_youtube(candidate):
        return _fetch_youtube(candidate)
    return _fetch_web_page(candidate)


def youtube_video_id(url: str) -> str | None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if host in {"youtu.be", "www.youtu.be"}:
        return parsed.path.strip("/") or None
    if "youtube" in host:
        query_id = parse_qs(parsed.query).get("v")
        if query_id:
            return query_id[0]
        match = re.match(r"/(?:shorts|embed|live)/([A-Za-z0-9_-]+)", parsed.path)
        if match:
            return match.group(1)
    return None


__all__ = ["SourceImportError", "extract_url_source", "youtube_video_id"]
