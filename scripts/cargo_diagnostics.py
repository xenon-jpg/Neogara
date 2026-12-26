#!/usr/bin/env python3
"""Turn Cargo JSON diagnostics into GitHub Actions error annotations."""

import json
import re
import sys
from pathlib import Path

ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")


def main() -> None:
    raw = Path(sys.argv[1]).read_text(errors="replace")
    messages: list[str] = []
    compiler_messages = 0
    for line in raw.splitlines():
        try:
            item = json.loads(line)
        except json.JSONDecodeError:
            continue
        if item.get("reason") == "compiler-message":
            message = item.get("message", {})
            messages.append(message.get("rendered") or message.get("message", "compiler error"))
            compiler_messages += 1
        elif item.get("reason") == "build-finished" and not item.get("success"):
            messages.append("cargo check failed")
    if not compiler_messages:
        plain_lines = [line for line in raw.splitlines() if not line.lstrip().startswith("{")]
        messages = plain_lines[-40:] if plain_lines else [raw[-8000:]]
    for message in messages[:40]:
        text = ANSI.sub("", message).strip()
        text = text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
        print("::error::" + text)


if __name__ == "__main__":
    main()
