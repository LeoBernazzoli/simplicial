#!/usr/bin/env python3
"""usage: scripts/parity_compare.py --expect <n> [--identity <file>] <digests file>...

The six-platform proof's last word (W5, #257): every platform's digests (scripts/parity_run.py wrote one file each)
set against every other's and against identity.txt, fixture by fixture. Fails on any difference between any two, on
a fixture one platform lacks or failed, and when fewer than <n> platforms reported. --identity: the digests to hold
them to (default engine/bench/identity.txt), as another host's parity test (JulixBase.jl's, J2) has them."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(path: Path) -> tuple[str, dict[tuple[str, str], str]]:
    name = path.stem
    out = {}
    for line in path.read_text().splitlines():
        if line.startswith("# ") and ":" in line and name == path.stem:
            name = line[2:line.index(":")]
        elif line and not line.startswith("#"):
            fixture, solver, *rest = line.split()
            out[(fixture, solver)] = " ".join(rest)
    return name, out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--expect", type=int, required=True, help="how many platforms must have reported")
    ap.add_argument("--identity", type=Path, default=ROOT / "engine" / "bench" / "identity.txt")
    ap.add_argument("files", type=Path, nargs="*")
    a = ap.parse_args()
    platforms = dict(read(f) for f in a.files)
    _, reference = read(a.identity)
    reference = {k: v for k, v in reference.items() if not k[0].endswith("-numbers")}
    bad = 0
    if len(platforms) < a.expect:
        print(f"FAIL: {len(platforms)} platforms reported ({', '.join(platforms) or 'none'}), want {a.expect}")
        bad += 1
    for key in sorted(reference):
        got = {p: d.get(key, "missing") for p, d in platforms.items()}
        same = all(v == reference[key] for v in got.values())
        bad += not same
        print(f"{'ok' if same else 'FAIL'}: {key[0]} {key[1]}: {reference[key]}"
              + ("" if same else "".join(f"\n  {p}: {v}" for p, v in sorted(got.items()))))
    for p, d in sorted(platforms.items()):
        extra = sorted(set(d) - set(reference))
        if extra:
            print(f"FAIL: {p} ran fixtures identity.txt lacks: {extra}")
            bad += 1
    print(f"{'ok' if not bad else 'FAIL'}: {len(platforms)} platforms ({', '.join(sorted(platforms))}), "
          f"{len(reference)} fixture runs, every platform against every other and identity.txt")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
