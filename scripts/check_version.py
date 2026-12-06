#!/usr/bin/env python3
"""The release has one version (#300): the engine's (engine/CMakeLists.txt, `project(paperboat VERSION x.y.z)` plus
`PAPERBOAT_PRERELEASE`) is package.json's, and a release tag v<version> is both. They drifted once: v0.1.8 shipped an
engine that said 0.1.7 (`--version`, station.wasm.json's build_image, the Toolkits dialog), as release.yml checked the
tag against package.json alone. CI runs this on every change; release.yml runs it with the tag.

usage: scripts/check_version.py [--root <checkout>] [--tag v<version>] [--self-test]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

PROJECT = re.compile(r"^\s*project\(\s*paperboat\s+VERSION\s+([0-9]+\.[0-9]+\.[0-9]+)\b", re.M)
PRERELEASE = re.compile(r'^\s*set\(\s*PAPERBOAT_PRERELEASE\s+"([^"]*)"\s*\)', re.M)


def engine_version(cmake: str) -> str | None:
    """The engine's version as CMakeLists.txt makes it: x.y.z, then -<prerelease> when there is one."""
    project = PROJECT.search(cmake)
    if not project:
        return None
    pre = PRERELEASE.search(cmake)
    return project.group(1) + (f"-{pre.group(1)}" if pre and pre.group(1) else "")


def problems(cmake: str, package: str, tag: str | None) -> list[str]:
    out = []
    engine = engine_version(cmake)
    if engine is None:
        return ["engine/CMakeLists.txt has no project(paperboat VERSION x.y.z)"]
    try:
        npm = json.loads(package).get("version")
    except ValueError as err:
        return [f"package.json doesn't parse: {err}"]
    if engine != npm:
        out.append(f"the engine is {engine} (engine/CMakeLists.txt) but package.json is {npm}: bump both")
    if tag is not None:
        v = tag.removeprefix("v")
        for name, have in (("engine/CMakeLists.txt", engine), ("package.json", npm)):
            if have != v:
                out.append(f"tag {tag} isn't {name}'s version ({have})")
    return out


def self_test() -> int:
    cmake = 'project(paperboat VERSION 0.2.0 LANGUAGES CXX)  # the one version\nset(PAPERBOAT_PRERELEASE "")\n'
    pre = cmake.replace('""', '"rc.1"')
    pkg = lambda v: json.dumps({"version": v})  # noqa: E731
    cases = [
        (problems(cmake, pkg("0.2.0"), None), 0),
        (problems(cmake, pkg("0.2.0"), "v0.2.0"), 0),
        (problems(cmake.replace("0.2.0", "0.1.7"), pkg("0.1.8"), None), 1),  # v0.1.8's drift
        (problems(cmake, pkg("0.2.0"), "v0.2.1"), 2),
        (problems(pre, pkg("0.2.0-rc.1"), "v0.2.0-rc.1"), 0),
        (problems(pre, pkg("0.2.0"), None), 1),
        (problems("project(other)", pkg("0.2.0"), None), 1),
    ]
    failed = [i for i, (got, want) in enumerate(cases) if len(got) != want]
    for i in failed:
        print(f"self-test case {i}: {cases[i][0]}", file=sys.stderr)
    print("check_version self-test:", "failed" if failed else f"ok ({len(cases)} cases)")
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--tag", help="a release tag, v<version>: both files must hold it")
    parser.add_argument("--self-test", action="store_true", help="check the check on known cases")
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    found = problems((args.root / "engine" / "CMakeLists.txt").read_text(encoding="utf-8"),
                     (args.root / "package.json").read_text(encoding="utf-8"), args.tag)
    for p in found:
        print(f"check_version: {p}", file=sys.stderr)
    if not found:
        print(f"check_version: ok ({engine_version((args.root / 'engine' / 'CMakeLists.txt').read_text(encoding='utf-8'))})")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
