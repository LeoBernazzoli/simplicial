#!/usr/bin/env python3
"""usage: scripts/station_host_check.py --engine <simplicial-engine> --host <paperboat-station> --work <dir>

QA's stations (engine/bench/stations: MotorMSDLumped, MotorMSDPID) started as a user starts them, `simplicial-engine
run`, which runs a C++ station in Paperboat's station host from its module (paperboat#301), headless and live. Each
run's records must be the module's own, bit for bit: the digest engine/bench/identity.txt gives for that fixture and
solver, which paperboat_bench takes over the same flow in the run core under Wasmtime (FNV-1a 64 over every record's
node, port, time, index and value, a NaN canonical). Each station's module must be built and current in
<work>/<station>/build-wasm (scripts/test_station_host.sh builds them): nothing is built here, PAPERBOAT_BIN is
`false`, so a start that would build fails instead."""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import shutil
import socket
import struct
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "protocol"))
from conformance import connect  # noqa: E402  the stdlib WebSocket client

FIXTURES = [("pid-position", "MotorMSDLumped"), ("modelica-pid", "MotorMSDPID")]
SOLVERS = ["rk4", "rk45", "cvode"]
DURATION = 3.0  # identity.txt's (paperboat_bench's kCheckDuration)


class Digest:
    """paperboat_bench's (engine/bench/bench.cpp, Digest)"""

    def __init__(self) -> None:
        self.h = 14695981039346656037
        self.records = 0

    def bytes(self, data: bytes) -> None:
        for b in data:
            self.h = ((self.h ^ b) * 1099511628211) & 0xFFFFFFFFFFFFFFFF

    def text(self, s: str) -> None:
        raw = s.encode()
        self.bytes(struct.pack("<Q", len(raw)) + raw)

    def number(self, v: float | None) -> None:  # a NaN is null in JSON: one value either way
        nan = v is None or math.isnan(v)
        self.bytes(struct.pack("<Q", 0x7FF8000000000000) if nan else struct.pack("<d", v))

    def sample(self, s: dict) -> None:
        self.records += 1
        self.text(s["node"])
        self.text(s.get("port", ""))
        self.number(s["t"])
        self.bytes(b"\x00")  # index: a time series' t is a time
        v = s["v"]
        if isinstance(v, list):
            for x in v:
                self.number(x)
        elif isinstance(v, str):
            self.text(v)
        else:
            self.number(v)

    def hex(self) -> str:
        return f"{self.h:016x}"


def samples(messages: list[dict]) -> list[dict]:
    out: list[dict] = []
    for m in messages:
        if m.get("type") == "signal":
            out.append(m)
        elif m.get("type") == "signals":
            out.extend(m["list"])
    return out


def digest_of(messages: list[dict]) -> str:
    d = Digest()
    for s in samples(messages):
        d.sample(s)
    return f"{d.hex()} {d.records}"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def flow_file(work: Path, bench: Path, fixture: str, station: str, solver: str) -> Path:
    psf = json.loads((bench / "flows" / f"{fixture}.psf").read_text())
    psf["run"] = {**psf.get("run", {}), "solver": solver, "duration": DURATION}
    psf["station"] = {k: v for k, v in psf["station"].items() if k != "sha256"} | {"path": station}  # its copy, beside
    out = work / f"{fixture}-{solver}.psf"
    out.write_text(json.dumps(psf))
    return out


def headless(engine: Path, station: Path, psf: Path, env: dict) -> list[dict]:
    # the flow file opened headless, as `paperboat open <flow> --run` does: its station found at its path
    r = subprocess.run([str(engine), "open", str(psf), "--run"], env=env, cwd=station,
                       capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        raise SystemExit(f"FAIL: {station.name} headless exited {r.returncode}:\n{r.stdout[-2000:]}\n{r.stderr[-2000:]}")
    messages = []
    for line in r.stdout.splitlines():
        if line.startswith("[") and "] {" in line:  # the engine says each of the station's lines as "[<domain>] <line>"
            line = line[line.index("] {") + 2:]
        if line.startswith("{"):
            try:
                messages.append(json.loads(line))
            except ValueError:
                pass
    return messages


async def live_run(port: int, flow: dict, settings: dict) -> list[dict]:
    deadline = time.monotonic() + 120
    while True:  # the host comes up once the start has checked its module
        try:
            async with connect("127.0.0.1", port) as ws:
                hello = json.loads(await ws.recv())
                if hello.get("type") != "hello":
                    raise SystemExit(f"FAIL: the station's first message isn't hello: {hello}")
                await ws.send(json.dumps({"type": "graph.run", "graph": flow, "settings": settings}))
                got: list[dict] = []
                while True:
                    m = json.loads(await asyncio.wait_for(ws.recv(), 120))
                    got.append(m)
                    if m.get("type") == "run.finished":
                        return got
        except (ConnectionError, OSError):
            if time.monotonic() > deadline:
                raise
            await asyncio.sleep(0.5)


def live(engine: Path, station: Path, psf: Path, env: dict) -> list[dict]:
    port = free_port()
    log = open(station.parent / f"{station.name}-live.log", "w")
    proc = subprocess.Popen([str(engine), "run", str(station), "--port", str(port)], env=env, cwd=station, stdout=log,
                            stderr=subprocess.STDOUT)
    try:
        doc = json.loads(psf.read_text())
        return asyncio.run(live_run(port, doc["flow"], doc["run"]))
    finally:
        proc.terminate()  # by its PID: the engine stops the host it started
        try:
            proc.wait(15)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", type=Path, required=True)
    ap.add_argument("--host", type=Path, required=True)
    ap.add_argument("--work", type=Path, required=True)
    a = ap.parse_args()
    bench = ROOT / "engine" / "bench"
    want = {}
    for line in (bench / "identity.txt").read_text().splitlines():
        if line and not line.startswith("#"):
            name, solver, digest, records = line.split()
            want[(name, solver)] = f"{digest} {records}"
    env = {**os.environ, "PAPERBOAT_STATION": str(a.host.resolve()), "PAPERBOAT_BIN": shutil.which("false") or "/bin/false",
           "PAPERBOAT_RUNTIME_DIR": str((a.work / "runtime").resolve())}
    bad = 0
    for fixture, name in FIXTURES:
        station = (a.work / name).resolve()
        for solver in SOLVERS:
            psf = flow_file(a.work.resolve(), bench, fixture, name, solver)
            runs = [("headless", headless(a.engine, station, psf, env))]
            if solver == "rk4":
                runs.append(("live", live(a.engine, station, psf, env)))
            for how, messages in runs:
                finished = [m for m in messages if m.get("type") == "run.finished"]
                got = digest_of(messages)
                ok = bool(finished) and finished[-1].get("status") == "done" and got == want[(fixture, solver)]
                bad += not ok
                print(f"{'ok' if ok else 'FAIL'}: {name} {fixture} {solver} {how}: {got}"
                      + ("" if ok else f", want {want[(fixture, solver)]}; finished {finished[-1:] or 'never'}"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
