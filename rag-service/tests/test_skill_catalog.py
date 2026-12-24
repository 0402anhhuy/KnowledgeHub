from __future__ import annotations

from pathlib import Path

from app.skills.catalog import render_skill_catalog
from app.skills.loader import Skill


def _skill(skill_id: str, description: str) -> Skill:
    return Skill(
        id=skill_id,
        name=skill_id,
        description=description,
        directory=Path("/tmp") / skill_id,
        body="body",
        files=("SKILL.md",),
    )


def test_catalog_renders_id_description_and_file_path() -> None:
    catalog = render_skill_catalog(
        [_skill("pdf-tools", "Read and fill PDF forms."), _skill("frontend", "Build modern UI.")]
    )

    assert catalog.startswith("<available_skills>")
    assert catalog.endswith("</available_skills>")
    assert "- pdf-tools: Read and fill PDF forms." in catalog
    assert "file: skills/pdf-tools/SKILL.md" in catalog
    assert "read tool" in catalog


def test_empty_skill_list_renders_empty_string() -> None:
    assert render_skill_catalog([]) == ""


def test_catalog_budget_clips_descriptions_without_dropping_skills() -> None:
    skills = [_skill(f"skill-{i}", "x" * 500) for i in range(10)]

    catalog = render_skill_catalog(skills, budget_chars=1200)

    for index in range(10):
        assert f"skill-{index}" in catalog
    assert "…" in catalog
    assert "x" * 500 not in catalog
