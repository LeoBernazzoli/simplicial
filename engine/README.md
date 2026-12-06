# engine

The C++20 engine and CLI of [Simplicial](../README.md): built-in toolkits, the generic station host,
the `paperboat/0` WebSocket session server and the `paperboat` command-line tool.

**Docs:** the [Technical Manual](https://paperboatlab.org/apps/simplicial/technical_manual.html) and [Stations](https://paperboatlab.org/apps/simplicial/stations.html) (sources in [`docs/`](../docs/))

## Layout

```text
toolkit/   paperboat::toolkit: built-in block and station packages, descriptor parser (run core);
           paperboat::solvers; paperboat::toolkit_host: installers, platform layer, plugin loader (host)
core/      paperboat::run: Station, graph compiler, run loop, executors (run core);
           paperboat::core: session, WebSocket server, records, processes (host)
tools/     paperboat CLI, paperboat-scratchpad and paperboat-catalog binaries
tests/     Catch2 test suite and SDK test stations
```

## Build

Requires CMake 3.25+, Ninja and a C++20 compiler:

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
```

The run core alone for WebAssembly (`wasm32-wasip1`, the pinned wasi-sdk): `../scripts/build_wasm.sh`
([Technical Manual](../docs/technical_manual.rst), "The run core and the host").

## Check

```sh
ctest --test-dir build --output-on-failure
```
