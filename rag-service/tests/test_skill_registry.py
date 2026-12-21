from pathlib import Path

import pytest

from app.skills.loader import SkillNotFoundError, SkillRegistry


def _write_skill(root: Path, slug: str, name: str, description: str, body: str) -> None:
    folder = root / slug
    folder.mkdir(parents=True)
    (folder / "SKILL.md").write_text(
        f"---\nname: {name}\ndescription: {description}\n---\n\n{body}\n",
        encoding="utf-8",
    )
    (folder / "notes.md").write_text("extra", encoding="utf-8")


def test_scan_reads_skill_folders(tmp_path: Path) -> None:
    _write_skill(
        tmp_path,
        "frontend-design",
        "frontend-design",
        "Visual design guidance for modern UI.",
        "# Frontend design",
    )
    _write_skill(
        tmp_path,
        "pdf",
        "pdf",
        "Read and fill PDF forms.",
        "# PDF",
    )

    registry = SkillRegistry(tmp_path)
    skills = registry.scan()

    assert [skill.id for skill in skills] == ["frontend-design", "pdf"]
    frontend = registry.get("frontend-design")
    assert frontend is not None
    assert frontend.path == "skills/frontend-design/SKILL.md"
    assert frontend.file_count == 2
    assert frontend.body.startswith("# Frontend design")


def test_auto_selection_matches_query(tmp_path: Path) -> None:
    _write_skill(
        tmp_path,
        "frontend-design",
        "frontend-design",
        "Visual design guidance for modern UI.",
        "# Frontend design",
    )
    _write_skill(
        tmp_path,
        "pdf",
        "pdf",
        "Read and fill PDF forms.",
        "# PDF",
    )

    registry = SkillRegistry(tmp_path)
    selected = registry.select(query="make this UI design more modern")

    assert [skill.id for skill in selected] == ["frontend-design"]


def test_explicit_selection_wins_and_unknown_raises(tmp_path: Path) -> None:
    _write_skill(tmp_path, "pdf", "pdf", "Read and fill PDF forms.", "# PDF")

    registry = SkillRegistry(tmp_path)
    selected = registry.select(query="anything", explicit=["pdf"], mode="Manual")

    assert [skill.id for skill in selected] == ["pdf"]
    with pytest.raises(SkillNotFoundError):
        registry.select(query="anything", explicit=["missing"], mode="Manual")
