#!/usr/bin/env python3
"""usage: scripts/parity_run.py --host <paperboat-station> --modules <dir> --out <file> [--platform <name>]
       scripts/parity_run.py --stations | --fixtures

The six-platform proof (W5, #257): every parity fixture's station module (scripts/parity_modules.sh built them once, in
<dir>) run headless in Paperboat's station host on this machine, on each solver identity.txt names, for its 3 s. Each
run's records are digested as paperboat_bench digests them (scripts/station_host_check.py's Digest) and written to
<file> in identity.txt's form, for scripts/parity_compare.py to set against every other platform's. Every digest must
also be identity.txt's: a run that fails, or differs, fails here too, naming the fixture.

The fixtures are engine/bench's (README.md) that are stations: QA's MotorMSDLumped and MotorMSDPID, MotorMSD (a torn
model, Articula's ODE path), Parity (a linear station and a model of maths-library calls) and Blocks (built-in blocks,
Eigen's and Boost.Math's among them). The -numbers fixtures run QA's stations on NumericModel inside the bench only;
their digests are their twins'. --stations lists the stations they run on; --fixtures each run, "fixture station flow
solver" a line, for another host's parity test (JulixBase.jl's, J2) to run the same."""
from __future__ import annotations

import argparse
import json
import os
import platform
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "protocol"))
from station_host_check import digest_of  # noqa: E402

BENCH = ROOT / "engine" / "bench"
DURATION = 3.0  # identity.txt's (paperboat_bench's kCheckDuration)
# fixture: (station, flow), as engine/bench/bench.cpp's fixtures()
FIXTURES = {
    "pid-position": ("MotorMSDLumped", "pid-position.psf"),
    "modelica-pid": ("MotorMSDPID", "modelica-pid.psf"),
    "motor-msd": ("MotorMSD", "motor-msd.psf"),
    "parity-models": ("Parity", "parity-models.psf"),
    "block-chain": ("Blocks", "block-chain.psf"),
    "discrete": ("Blocks", "discrete.psf"),
    "special-functions": ("Blocks", "special-functions.psf"),
}


def identity() -> dict[tuple[str, str], str]:
    out = {}
    for line in (BENCH / "identity.txt").read_text().splitlines():
        if line and not line.startswith("#"):
            name, solver, digest, records = line.split()
            out[(name, solver)] = f"{digest} {records}"
    return out


def runs() -> list[tuple[str, str]]:
    """Every (fixture, solver) identity.txt has for a station; one it has that is neither fails."""
    out = []
    for fixture, solver in sorted(identity()):
        if fixture in FIXTURES:
            out.append((fixture, solver))
        elif not fixture.endswith("-numbers"):
            raise SystemExit(f"parity_run.py: identity.txt's {fixture} has no station here: add it to FIXTURES")
    missing = sorted(set(FIXTURES) - {f for f, _ in out})
    if missing:
        raise SystemExit(f"parity_run.py: identity.txt has no digests for {', '.join(missing)}")
    return out


def messages_of(stdout: str) -> list[dict]:
    out = []
    for line in stdout.splitlines():
        if line.startswith("{"):
            try:
                out.append(json.loads(line))
            except ValueError:
                pass
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--stations", action="store_true", help="print the stations the fixtures run on, one a line")
    ap.add_argument("--fixtures", action="store_true", help='print each run, "fixture station flow solver" a line')
    ap.add_argument("--host", type=Path)
    ap.add_argument("--modules", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--platform", default=f"{platform.system()}-{platform.machine()}".lower())
    a = ap.parse_args()
    if a.stations:
        print("\n".join(sorted({s for s, _ in FIXTURES.values()})))
        return 0
    if a.fixtures:
        print("\n".join(f"{f} {FIXTURES[f][0]} {FIXTURES[f][1]} {s}" for f, s in runs()))
        return 0
    if not (a.host and a.modules and a.out):
        ap.error("give --host, --modules and --out")
    want = identity()
    lines = [f"# {a.platform}: parity fixtures in paperboat-station ({DURATION:g} s of each): fixture solver fnv1a64 records"]
    bad = 0
    with tempfile.TemporaryDirectory(prefix="pb-parity-") as tmp:
        work = Path(tmp)
        # the host's own folders (its precompile cache among them) in the run's folder, never the user's
        env = {**os.environ, "PAPERBOAT_RUNTIME_DIR": str(work / "runtime"), "XDG_CACHE_HOME": str(work / "cache"),
               "PAPERBOAT_HOME": str(work / "home")}
        for fixture, solver in runs():
            station, flow = FIXTURES[fixture]
            folder = (a.modules / station).resolve()
            psf = json.loads((BENCH / "flows" / flow).read_text())
            psf["run"] = {**psf.get("run", {}), "solver": solver, "duration": DURATION}
            psf.pop("station", None)
            path = work / f"{fixture}-{solver}.psf"
            path.write_text(json.dumps(psf))
            r = subprocess.run([str(a.host), "--module", str(folder / "station.wasm"), "--descriptor",
                                str(folder / "descriptor.toml"), "--run", "--psf", str(path)],
                               cwd=folder, env=env, capture_output=True, text=True, timeout=600)
            messages = messages_of(r.stdout)
            finished = [m for m in messages if m.get("type") == "run.finished"]
            done = r.returncode == 0 and bool(finished) and finished[-1].get("status") == "done"
            got = digest_of(messages)
            ok = done and got == want[(fixture, solver)]
            bad += not ok
            lines.append(f"{fixture} {solver} {got}" if done else f"{fixture} {solver} failed")
            print(f"{'ok' if ok else 'FAIL'}: {fixture} {solver}: {got}"
                  + ("" if ok else f", want {want[(fixture, solver)]}; exit {r.returncode}, finished {finished[-1:] or 'never'}"
                     f"\n{r.stderr[-2000:]}"), flush=True)
    a.out.write_text("\n".join(lines) + "\n")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
