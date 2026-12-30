"""ADR-0002: the calculation core does not know Home Assistant."""

from __future__ import annotations

import ast
import sys
from pathlib import Path

ENGINE = (
    Path(__file__).resolve().parent.parent
    / "custom_components"
    / "bright_side"
    / "engine"
)


def test_engine_imports_only_the_standard_library() -> None:
    files = sorted(ENGINE.glob("*.py"))
    assert files
    for path in files:
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                roots = [alias.name.split(".")[0] for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                # One dot stays inside the engine; two would leave it.
                assert node.level <= 1, f"{path.name} reaches out of the engine"
                roots = [] if node.level else [(node.module or "").split(".")[0]]
            else:
                continue
            for root in roots:
                assert root in sys.stdlib_module_names, f"{path.name} imports {root}"
