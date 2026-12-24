"""Load project skills from ``skills/<name>/SKILL.md`` folders.

The folder layout is the contract: one directory per skill, with a ``SKILL.md``
whose YAML frontmatter carries ``name`` and ``description``. The body of that
file is the instruction text handed to the model when the skill is used.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

SKILL_FILE = "SKILL.md"
_SLUG = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
_TOKEN = re.compile(r"[a-z0-9]+")
_FRONTMATTER_END = re.compile(r"^---\s*$", re.MULTILINE)

# Từ dừng tiếng Anh + tiếng Việt phổ biến trong prompt, để chấm điểm skill.
_STOPWORDS = {
    "the", "and", "for", "with", "this", "that", "from", "into", "your", "you",
    "please", "help", "using", "use", "can", "should", "would", "about", "what",
    "when", "where", "which", "how", "why", "all", "any", "not", "are", "was",
    "were", "has", "have", "had", "will", "just", "then", "than", "them", "they",
    "cua", "cho", "voi", "trong", "nhung", "mot", "cac", "hay", "giup", "toi",
    "ban", "nay", "do", "thi", "la", "va", "de", "khi", "nhu", "duoc", "lam",
    "viet", "tao", "them", "sua", "xem", "gui", "can", "phai",
    "to", "in", "of", "is", "it", "on", "or", "as", "at", "by", "be", "do",
    "we", "my", "me", "so", "up", "if", "no", "an",
}


class SkillNotFoundError(ValueError):
    """Raised when an explicitly selected skill does not exist on disk."""


@dataclass(frozen=True, slots=True)
class Skill:
    id: str
    name: str
    description: str
    directory: Path
    body: str
    files: tuple[str, ...]

    @property
    def path(self) -> str:
        return f"skills/{self.id}/{SKILL_FILE}"

    @property
    def file_count(self) -> int:
        return len(self.files)


def _normalize(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", str(text or "").lower())
    return "".join(char for char in decomposed if unicodedata.category(char) != "Mn")


def _tokens(text: str) -> set[str]:
    return {
        token
        for token in _TOKEN.findall(_normalize(text))
        if len(token) >= 2 and token not in _STOPWORDS
    }


def _split_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    if not text.startswith("---"):
        return {}, text
    match = _FRONTMATTER_END.search(text, 3)
    if match is None:
        return {}, text
    raw_meta = text[3:match.start()]
    body = text[match.end():].lstrip("\r\n")
    try:
        parsed = yaml.safe_load(raw_meta)
    except yaml.YAMLError:
        return {}, body
    return (parsed if isinstance(parsed, dict) else {}), body


def resolve_skills_root(configured: str | None) -> Path:
    """Resolve the skills folder for local runs, the repo root, and Docker."""
    raw = Path(configured or "../skills").expanduser()
    repo_root = Path(__file__).resolve().parents[3]
    candidates: list[Path] = []
    if raw.is_absolute():
        candidates.append(raw)
    else:
        candidates.extend([Path.cwd() / raw, repo_root / raw])
    candidates.extend([repo_root / "skills", repo_root / "rag-service" / "data" / "skills", Path("/app/skills")])
    for candidate in candidates:
        if candidate.is_dir():
            return candidate.resolve()
    return candidates[0].resolve()


class SkillRegistry:
    """Read-only view of the skills folder. Files are the source of truth."""

    def __init__(self, root: Path) -> None:
        self.root = root

    @classmethod
    def from_setting(cls, root: str | None) -> SkillRegistry:
        return cls(resolve_skills_root(root))

    def scan(self) -> list[Skill]:
        if not self.root.is_dir():
            return []
        skills: list[Skill] = []
        try:
            children = sorted(self.root.iterdir(), key=lambda item: item.name.lower())
        except OSError:
            return []
        for child in children:
            if not child.is_dir() or not _SLUG.match(child.name):
                continue
            skill_file = child / SKILL_FILE
            if not skill_file.is_file():
                continue
            try:
                if not skill_file.resolve().is_relative_to(self.root):
                    continue
                text = skill_file.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            meta, body = _split_frontmatter(text)
            description = " ".join(str(meta.get("description") or "").split())
            name = str(meta.get("name") or child.name).strip() or child.name
            try:
                files = tuple(
                    sorted(
                        path.relative_to(child).as_posix()
                        for path in child.rglob("*")
                        if path.is_file()
                    )
                )
            except OSError:
                files = (SKILL_FILE,)
            skills.append(
                Skill(
                    id=child.name,
                    name=name,
                    description=description,
                    directory=child,
                    body=body,
                    files=files,
                )
            )
        return skills

    def get(self, skill_id: str) -> Skill | None:
        normalized = str(skill_id or "").strip()
        if not _SLUG.match(normalized):
            return None
        return next((skill for skill in self.scan() if skill.id == normalized), None)

    @staticmethod
    def rank(skills: list[Skill], query: str) -> list[tuple[Skill, int]]:
        query_tokens = _tokens(query)
        query_text = _normalize(query)
        ranked: list[tuple[Skill, int]] = []
        for skill in skills:
            body_tokens = _tokens(f"{skill.id} {skill.name} {skill.description}")
            score = len(query_tokens & body_tokens)
            score += 2 * len(query_tokens & _tokens(f"{skill.id} {skill.name}"))
            if _normalize(skill.id) and _normalize(skill.id) in query_text:
                score += 10
            if score > 0:
                ranked.append((skill, score))
        ranked.sort(key=lambda item: (-item[1], item[0].id))
        return ranked

    def select(
        self,
        *,
        query: str,
        explicit: list[str] | None = None,
        mode: str = "Auto",
        limit: int = 2,
    ) -> list[Skill]:
        skills = self.scan()
        by_id = {skill.id: skill for skill in skills}

        requested: list[str] = []
        for skill_id in explicit or []:
            cleaned = str(skill_id).strip()
            if cleaned and cleaned not in requested:
                requested.append(cleaned)
        if requested:
            missing = [skill_id for skill_id in requested if skill_id not in by_id]
            if missing:
                raise SkillNotFoundError(
                    "Unknown skill(s): " + ", ".join(sorted(missing))
                )
            return [by_id[skill_id] for skill_id in requested]

        if str(mode or "Auto").strip().lower() != "auto":
            return []

        ranked = self.rank(skills, query)
        return [skill for skill, _score in ranked[: max(0, limit)]]


__all__ = [
    "SKILL_FILE",
    "Skill",
    "SkillNotFoundError",
    "SkillRegistry",
    "resolve_skills_root",
]
