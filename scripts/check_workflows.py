"""Every GitHub workflow parses as YAML (release.yml didn't after #125: a ': ' in a plain `run:` made it a mapping,
and GitHub then ran no job at all, a tag included), and every `uses:` is pinned to a commit SHA, its tag in a
comment (#169): a moved tag never runs with the release's credentials. Dependabot moves the pins.
`python3 scripts/check_workflows.py`; CI runs it."""

import re
import sys
from pathlib import Path

import yaml

# a step's `uses:` or a flow mapping's `{ uses: … }`: a local ./action, or owner/repo[/path]@<40 hex>
USES = re.compile(r"""(?:^[\s-]*|\{\s*)uses:\s*["']?([^\s"',}#]+)""")
PINNED = re.compile(r"^(\./|[^@]+@[0-9a-f]{40}$)")


def unpinned(text: str) -> list[str]:
    return [f"{n}: {m.group(1)}" for n, line in enumerate(text.splitlines(), 1)
            if (m := USES.search(line.split("#", 1)[0])) and not PINNED.match(m.group(1))]


assert unpinned("      - uses: actions/checkout@v5\n    uses: o/r/.github/workflows/x.yml@main") == \
    ["1: actions/checkout@v5", "2: o/r/.github/workflows/x.yml@main"]
assert not unpinned("  - uses: a/b@" + "0" * 40 + "  # v1\n  - uses: ./local\n  - { uses: 'a/b@" + "f" * 40 + "' }")

bad = 0
for f in sorted((Path(__file__).resolve().parent.parent / ".github" / "workflows").glob("*.y*ml")):
    try:
        doc = yaml.safe_load(f.read_text())
        if not isinstance(doc, dict) or not isinstance(doc.get("jobs"), dict) or not doc["jobs"]:
            raise ValueError("no jobs")
        if loose := unpinned(f.read_text()):
            raise ValueError("pin these to a commit SHA, the tag in a comment: " + ", ".join(loose))
        print(f"ok  {f.name}")
    except Exception as err:  # a scanner error, or a file that isn't a workflow
        print(f"BAD {f.name}: {err}")
        bad += 1
sys.exit(1 if bad else 0)
