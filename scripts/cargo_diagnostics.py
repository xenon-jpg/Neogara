#!/usr/bin/env python3
"""Turn Cargo JSON diagnostics into concise GitHub Actions annotations."""

import json
import re
import sys
from pathlib import Path

ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
PROGRESS = re.compile(
    r"^\s*(Checking|Compiling|Downloading|Downloaded|Updating|Locking|Adding|Fresh|Blocking|Waiting)\b"
)


def annotation_text(value: str) -> str:
    text = ANSI.sub("", value).strip()
    return text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def main() -> None:
    raw = Path(sys.argv[1]).read_text(errors="replace")
    messages: list[str] = []
    for line in raw.splitlines():
        try:
            item = json.loads(line)
        except json.JSONDecodeError:
            continue
        if item.get("reason") == "compiler-message":
            message = item.get("message", {})
            if message.get("level") == "error":
                messages.append(message.get("rendered") or message.get("message", "compiler error"))

    if not messages:
        plain_lines = []
        for line in raw.splitlines():
            if line.lstrip().startswith("{"):
                continue
            clean = ANSI.sub("", line).strip()
            if clean and not PROGRESS.match(clean):
                plain_lines.append(clean)
        if plain_lines:
            messages = ["\n".join(plain_lines[-20:])]
        else:
            messages = [raw[-3500:]]

    for message in messages[:10]:
        print("::error::" + annotation_text(message))


if __name__ == "__main__":
    main()
