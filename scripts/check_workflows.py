"""Every GitHub workflow parses as YAML (release.yml didn't after #125: a ': ' in a plain `run:` made it a mapping,
and GitHub then ran no job at all, a tag included). `python3 scripts/check_workflows.py`; CI runs it."""

import sys
from pathlib import Path

import yaml

bad = 0
for f in sorted((Path(__file__).resolve().parent.parent / ".github" / "workflows").glob("*.y*ml")):
    try:
        doc = yaml.safe_load(f.read_text())
        if not isinstance(doc, dict) or not isinstance(doc.get("jobs"), dict) or not doc["jobs"]:
            raise ValueError("no jobs")
        print(f"ok  {f.name}")
    except Exception as err:  # a scanner error, or a file that isn't a workflow
        print(f"BAD {f.name}: {err}")
        bad += 1
sys.exit(1 if bad else 0)
