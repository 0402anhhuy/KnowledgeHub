"""Render the progressive-disclosure skill catalog for the agent prompt.

Skills are listed in the system prompt as a compact catalog (id, description,
file path). The model loads a matching skill on demand with the ``read`` tool,
so full skill bodies never bloat every request.
"""

from __future__ import annotations

from app.skills.loader import Skill

SKILLS_OPEN = "<available_skills>"
SKILLS_CLOSE = "</available_skills>"
CATALOG_BUDGET_CHARS = 6000
MIN_DESCRIPTION_CHARS = 80

_GUIDANCE = (
    "Each entry below is a skill: instructions stored on disk for a specific kind of task. "
    "When one matches what you are about to do, read its file with the read tool BEFORE you "
    "start, then follow its instructions. Ignore skills that do not apply and do not read "
    "them speculatively."
)


def render_skill_catalog(
    skills: list[Skill],
    *,
    budget_chars: int = CATALOG_BUDGET_CHARS,
) -> str:
    """Return the catalog block, or an empty string when there are no skills."""
    if not skills:
        return ""
    budget = max(0, budget_chars)

    def entry(skill: Skill, description: str) -> str:
        return f"- {skill.id}: {description}\n  file: {skill.path}"

    lines = [entry(skill, skill.description or "(no description)") for skill in skills]
    total = sum(len(line) for line in lines)
    if total <= budget:
        return "\n".join([SKILLS_OPEN, _GUIDANCE, "", *lines, SKILLS_CLOSE])

    overhead = sum(len(skill.id) + len(skill.path) + 12 for skill in skills)
    per_description = max(
        MIN_DESCRIPTION_CHARS,
        (budget - overhead) // max(1, len(skills)),
    )
    clipped: list[str] = []
    for skill in skills:
        description = skill.description or "(no description)"
        if len(description) > per_description:
            description = description[: per_description - 1].rstrip() + "…"
        clipped.append(entry(skill, description))
    return "\n".join([SKILLS_OPEN, _GUIDANCE, "", *clipped, SKILLS_CLOSE])


__all__ = [
    "CATALOG_BUDGET_CHARS",
    "MIN_DESCRIPTION_CHARS",
    "SKILLS_CLOSE",
    "SKILLS_OPEN",
    "render_skill_catalog",
]
