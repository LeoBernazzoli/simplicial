#!/usr/bin/env python3
"""The NaN rule's lint (#255): the run core never reads a NaN's sign or payload.

WebAssembly leaves only a NaN's sign and payload free to differ between CPUs. A run gives the same bits
everywhere if the code that computes it never looks at them. This lint reads the run core's C++ (what
builds for WebAssembly: paperboat_run, paperboat_toolkit, paperboat_solvers) and flags the ways to look:

  signbit, copysign      a NaN's sign
  std::bit_cast, memcpy  a double's bits
  reinterpret_cast<T*>   the same, through a pointer
  std::hash<double>      hashing a double: a NaN's payload picks the bucket
  printf of a double     "%g" and the like print a negative NaN as "-nan" (the format on any line of the call)
  std::to_string         takes a double too, and writes "-nan"
  output streams         cout, cerr, clog, ostream, (o)stringstream: `<<` of a double writes "-nan"
  "-nan"                 the same, written out

Compare doubles with paperboat::toolkit::same_number, print them with number_text and integers with
integer_text (paperboat/toolkit/number.hpp; it takes integers only, so the compiler finds a double). A use that is fine (the NaN is handled first, the value can't be NaN)
carries `// nan-ok: <why>` on its line or the line above.

usage: scripts/nan_lint.py [--root <checkout>] [--self-test]
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

# The host stays native (ARCHITECTURE.md): its files are not the run core's. Keep these in step with
# paperboat_toolkit_host's and paperboat_run's sources (engine/toolkit/CMakeLists.txt, engine/core/CMakeLists.txt)
# and with the boundary test's header list (engine/tests/CMakeLists.txt, run_core_reaches_no_host).
HOST_FILES = {"installer", "platform", "self", "update", "plugin"}
CORE_RUN_SOURCES = {"station", "graph", "cache", "run", "executors", "analysis", "sample", "system", "station_module"}
CORE_RUN_HEADERS = {"run", "graph", "executor", "station", "cache", "sample", "system"}

RULES: list[tuple[str, re.Pattern[str]]] = [
    ("signbit reads a NaN's sign", re.compile(r"\bsignbit\s*\(")),
    ("copysign reads a NaN's sign", re.compile(r"\bcopysign[fl]?\s*\(")),
    ("a bit cast reads a double's bits", re.compile(r"\bbit_cast\s*<")),
    ("memcpy can read a double's bits", re.compile(r"\bmemcpy\s*\(")),
    ("a cast to a pointer can read a double's bits", re.compile(r"\breinterpret_cast\s*<[^>]*\*\s*>")),
    ("hashing a double reads a NaN's payload", re.compile(r"\bhash\s*<\s*(?:long\s+)?(?:double|float)\s*>")),
    ("std::to_string of a double writes a NaN's sign", re.compile(r"\bstd::to_string\s*\(")),
    ("an output stream writes a NaN's sign", re.compile(r"\b(?:std::)?(?:cout|cerr|clog)\b|\bo?stringstream\b|\bostream\b")),
    ("\"-nan\" is a NaN's sign", re.compile(r"\"-nan\"", re.IGNORECASE)),
]
PRINTF = ("printf of a double prints a NaN's sign", re.compile(r"\b(?:printf|fprintf|sprintf|snprintf|vsnprintf)\s*\("))
FLOAT_CONVERSION = re.compile(r"%[-+ #0-9.*]*(?:l|L)?[aAeEfFgG]")
STRING = re.compile(r'"(?:[^"\\]|\\.)*"')
ALLOW = re.compile(r"//\s*nan-ok:\s*\S")
LINE_COMMENT = re.compile(r"^\s*//")


def run_core_files(root: Path) -> list[Path]:
    engine = root / "engine"
    files: list[Path] = []
    for name in sorted(CORE_RUN_SOURCES):
        files.append(engine / "core" / "src" / f"{name}.cpp")
    for name in sorted(CORE_RUN_HEADERS):
        files.append(engine / "core" / "include" / "paperboat" / "core" / f"{name}.hpp")
    files.append(engine / "core" / "include" / "paperboat" / "system.h")  # the station ABI
    for base in (engine / "toolkit" / "src", engine / "toolkit" / "include" / "paperboat" / "toolkit"):
        for path in sorted(base.rglob("*")):
            if path.suffix not in {".cpp", ".hpp", ".h"} or path.stem in HOST_FILES and path.parent == base:
                continue
            files.append(path)
    return [f for f in files if f.is_file()]


def strip_comment(line: str) -> str:
    """The line without a trailing // comment (one inside a string literal stays)."""
    at = 0
    while (at := line.find("//", at)) >= 0:
        if line[:at].count('"') % 2 == 0:
            return line[:at]
        at += 2
    return line


def call_strings(code: list[str], i: int, start: int) -> tuple[str, int]:
    """The string literals of the call that starts at code[i][start:], up to its closing parenthesis, and its
    last line. A call left open after 20 lines ends there."""
    depth, strings, j, k = 0, [], i, start
    while j < len(code) and j < i + 20:
        line = code[j]
        while k < len(line):
            if line[k] == '"' and (m := STRING.match(line, k)):
                strings.append(m.group(0))
                k = m.end()
                continue
            if line[k] == "(":
                depth += 1
            elif line[k] == ")":
                depth -= 1
                if depth == 0:
                    return "".join(strings), j
            k += 1
        j, k = j + 1, 0
    return "".join(strings), min(j, len(code) - 1)


def check_text(text: str) -> list[tuple[int, str, str]]:
    """(line number, rule, line) for each use not allowed."""
    found = []
    lines = text.splitlines()
    code = ["" if LINE_COMMENT.match(line) else strip_comment(line) for line in lines]
    allowed = lambda first, last: any(ALLOW.search(lines[k]) for k in range(max(first - 1, 0), last + 1))
    for i, line in enumerate(code):
        for why, rule in RULES:
            if rule.search(line) and not allowed(i, i):
                found.append((i + 1, why, lines[i].strip()))
        # a printf's format may be on any line of the call: read the call whole
        for m in PRINTF[1].finditer(line):
            formats, last = call_strings(code, i, m.start())
            if FLOAT_CONVERSION.search(formats) and not allowed(i, last):
                found.append((i + 1, PRINTF[0], lines[i].strip()))
    return found


def self_test() -> int:
    cases = [
        ("if (std::signbit(x)) y = 1;", 1),
        ("return std::copysign(1.0, x);", 1),
        ("auto b = std::bit_cast<std::uint64_t>(x);", 1),
        ("std::memcpy(&b, &x, 8);", 1),
        ("auto* p = reinterpret_cast<const unsigned char*>(&x);", 1),
        ("std::unordered_map<double, int, std::hash<double>> m;", 1),
        ('std::snprintf(buf, sizeof buf, "%.4g", v);', 1),
        ('std::printf("%s = %f\\n", k.c_str(), v);', 1),
        ('if (s == "-nan") return;', 1),
        ('std::snprintf(buf, sizeof buf, "%.4g", v);  // nan-ok: v is checked finite', 0),
        ('// nan-ok: v is a time\nstd::snprintf(buf, sizeof buf, "%g s", v);', 0),
        ('std::snprintf(buf, sizeof buf, "%g", v);  // nan-ok:', 1),  # a reason is required
        ('std::snprintf(buf, sizeof buf, "%zu blocks", n);', 0),
        ('std::snprintf(buf, sizeof buf, "%s", s.c_str());', 0),
        ("return {\"at\", reinterpret_cast<std::uintptr_t>(p)};", 0),  # a pointer's address, not a double's bits
        ("// std::signbit(x) in a comment", 0),
        ("return same_number(a, b);", 0),
        ('std::snprintf(b, sizeof b,\n              "%g", v);', 1),  # the format on the next line
        ('std::snprintf(b, sizeof b,\n              "%g", v);  // nan-ok: v is checked finite', 0),
        ('std::snprintf(what, sizeof what, "running %zu blocks",\n              n);', 0),
        ("auto s = std::to_string(v);", 1),
        ("auto s = integer_text(n);", 0),
        ("std::ostringstream o; o << v;", 1),
        ("std::cerr << v;", 1),
        ("std::istringstream in(text);", 0),  # reading text, not writing a double
    ]
    failed = 0
    for text, want in cases:
        got = len(check_text(text))
        if got != want:
            failed += 1
            print(f"self-test: {text!r}: {got} finding(s), want {want}", file=sys.stderr)
    print("nan_lint self-test:", "failed" if failed else f"ok ({len(cases)} cases)")
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--self-test", action="store_true", help="check the lint on known snippets")
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    files = run_core_files(args.root)
    if not files:
        print(f"nan_lint: no run core files under {args.root}", file=sys.stderr)
        return 2
    findings = 0
    for path in files:
        for line, why, text in check_text(path.read_text(encoding="utf-8", errors="replace")):
            findings += 1
            print(f"{path.relative_to(args.root)}:{line}: {why}: {text}")
    if findings:
        print(f"nan_lint: {findings} use(s) that may read a NaN's sign or payload; use paperboat/toolkit/number.hpp, "
              "or add `// nan-ok: <why>` (#255)", file=sys.stderr)
        return 1
    print(f"nan_lint: ok ({len(files)} files)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
