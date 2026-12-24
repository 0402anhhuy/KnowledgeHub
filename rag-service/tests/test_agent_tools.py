from __future__ import annotations

import json
from pathlib import Path

from app.agent.tools import ToolContext, execute_tool


def _context(tmp_path: Path) -> ToolContext:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    skills = tmp_path / "skills"
    (skills / "demo").mkdir(parents=True)
    (skills / "demo" / "SKILL.md").write_text("---\nname: demo\n---\n# Demo skill\n", encoding="utf-8")
    return ToolContext(workspace_root=workspace, skills_root=skills)


def test_write_read_edit_and_aliases(tmp_path: Path) -> None:
    context = _context(tmp_path)

    written = execute_tool("write", {"path": "src/app.py", "content": "print('hello')\n"}, context)
    assert written.success is True
    assert (context.workspace_root / "src" / "app.py").is_file()

    read = execute_tool("read_file", json.dumps({"path": "src/app.py"}), context)
    assert read.success is True
    assert "1: print('hello')" in read.output

    edited = execute_tool(
        "edit",
        {
            "path": "src/app.py",
            "edits": [{"old_string": "hello", "new_string": "world"}],
        },
        context,
    )
    assert edited.success is True
    assert (context.workspace_root / "src" / "app.py").read_text(encoding="utf-8") == "print('world')\n"


def test_reads_skill_files_but_never_writes_them(tmp_path: Path) -> None:
    context = _context(tmp_path)

    read = execute_tool("read", {"path": "skills/demo/SKILL.md"}, context)
    assert read.success is True
    assert "# Demo skill" in read.output

    write = execute_tool("write", {"path": "skills/demo/SKILL.md", "content": "hack"}, context)
    assert write.success is False
    assert "read-only" in write.output


def test_paths_cannot_escape_workspace(tmp_path: Path) -> None:
    context = _context(tmp_path)
    outside = tmp_path / "secret.txt"
    outside.write_text("TOP-SECRET-CONTENT", encoding="utf-8")

    relative = execute_tool("read", {"path": "../secret.txt"}, context)
    absolute = execute_tool("read", {"path": str(outside)}, context)

    assert relative.success is False
    assert absolute.success is False
    assert "allowed root" in relative.output
    assert "TOP-SECRET-CONTENT" not in relative.output


def test_glob_and_grep_find_workspace_files(tmp_path: Path) -> None:
    context = _context(tmp_path)
    (context.workspace_root / "src").mkdir()
    (context.workspace_root / "src" / "main.py").write_text("def hello_world():\n    pass\n", encoding="utf-8")
    (context.workspace_root / "README.md").write_text("Hello world\n", encoding="utf-8")

    globbed = execute_tool("glob", {"pattern": "**/*.py"}, context)
    assert globbed.success is True
    assert "src/main.py" in globbed.output

    grepped = execute_tool("grep", {"pattern": "hello_world"}, context)
    assert grepped.success is True
    assert "src/main.py:1:" in grepped.output


def test_edit_rejects_ambiguous_match_without_replace_all(tmp_path: Path) -> None:
    context = _context(tmp_path)
    (context.workspace_root / "a.txt").write_text("x\nx\n", encoding="utf-8")

    ambiguous = execute_tool(
        "edit",
        {"path": "a.txt", "edits": [{"old_string": "x", "new_string": "y"}]},
        context,
    )
    all_matches = execute_tool(
        "edit",
        {
            "path": "a.txt",
            "edits": [{"old_string": "x", "new_string": "y", "replace_all": True}],
        },
        context,
    )

    assert ambiguous.success is False
    assert "appears 2 times" in ambiguous.output
    assert all_matches.success is True
    assert (context.workspace_root / "a.txt").read_text(encoding="utf-8") == "y\ny\n"
