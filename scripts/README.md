# scripts

What CI runs, runnable locally with the same flags. Builds and tests are niced (`nice -n 15`) and use two jobs
unless `JOBS` says otherwise (CI sets `JOBS=4`). A build goes through ccache when it is installed.

| script | what | when |
| --- | --- | --- |
| `build.sh [<cmake args>]` | configure and build the engine into `engine/build` (`BUILD_DIR`, `BUILD_TYPE`, `TARGET`) | before the tests or the e2e: `scripts/build.sh -DPAPERBOAT_BUILD_TESTS=ON` |
| `build_wasm.sh [<cmake args>]` | the run core (`paperboat_run`, `paperboat_toolkit`, `paperboat_solvers`, SUNDIALS) for `wasm32-wasip1` into `engine/build/<preset>` (`BUILD_DIR`: relative to the checkout, or absolute), with the `wasm` preset (`PRESET`; `wasm-tests` adds `paperboat_core_tests`); the toolchain is `WASI_SDK_PREFIX`'s, else `wasm_toolchain.sh`'s | CI's `wasm` job (#255) |
| `test_wasm.sh [<ctest args>]` | the run core's tests (`paperboat_core_tests`) as WebAssembly under the pinned Wasmtime, in `engine/build/wasm-tests` (`BUILD_DIR`); no sandbox needed, they touch no host | after `PRESET=wasm-tests build_wasm.sh`; CI's `wasm` job |
| `bench.sh [<paperboat_bench args>]` | the engine's benchmark (`engine/bench`, #258) natively and under Wasmtime (60 s of each fixture by default, the median of 7 runs), and a Markdown table of both with their ratio and whether the bits match; `NATIVE_ONLY=1` skips WebAssembly; the raw lines go to `engine/build/bench` (`OUT`) | by hand; every E1 PR reports its table |
| `wasm_toolchain.sh [<dir>]` | download the pinned wasi-sdk 34 and Wasmtime 48.0.11 (with `WITH_C_API=1`, its C API too) into `<dir>` (`WASM_TOOLS`, default `~/.cache/simplicial-wasm`), checked by sha256, and print `WASI_SDK_PREFIX=` and `WASMTIME=` (and `WASMTIME_C_API=`) | `build_wasm.sh`; CI appends its output to `$GITHUB_ENV` |
| `build_station_module.sh <station dir> [<out dir>]` | a station's module, `station.wasm`, from its folder as it is (`main.cpp`, `domain/*.cpp`), into `<out dir>` (default `<station dir>/build-wasm`); prints its path. Toolkits to link in: `STATION_TOOLKITS` (static WebAssembly libraries); against an installed SDK: `PAPERBOAT_SDK` | Articula's export, and later `paperboat pack` (W3) (#256) |
| `build_wasm_sdk.sh <prefix>` | the run core for `wasm32-wasip1` installed as the WebAssembly SDK under `<prefix>` (libraries, headers, the module's entry, `lib/cmake/Paperboat`), built in `engine/build/wasm-sdk` | paperboat's build image (paperboat#300) |
| `test_wasm_sdk.sh` | builds the test station's module against the SDK, then again with the SDK and the station moved: the same bytes, no paths; drives it through the station ABI | CI's `wasm` job |
| `test_station_module.sh` | the test station (`engine/tests/module-station`) as `station.wasm`, driven through the station ABI by a native host on Wasmtime's C API (`engine/tests/module-host`) | CI's `wasm` job (#256) |
| `test.sh [<ctest args>]` | the engine's tests (ctest), in a sandbox (`sandbox.sh --`); run directly or by ctest, `paperboat_tests` refuses outside one | after `build.sh -DPAPERBOAT_BUILD_TESTS=ON` |
| `check_bare_host.sh` | `check` on a bare Fedora host: no websockets or jsonschema, the protocol's conformance, a new C++ station | in `fedora:43` (CI); it fails on a machine with either module |
| `changed.sh <name>=<paths>...` | whether a group of paths changed since the base (`BASE`), as `<name>=true\|false` | CI's `Changed paths`: what a pull request must run |
| `check_workflows.py` | every workflow parses as YAML and has jobs, and every `uses:` is pinned to a commit SHA | CI (Protocol types current); before you push a workflow change |
| `check_version.py [--tag v<version>] [--self-test]` | one version (#300): the engine's (`engine/CMakeLists.txt`, `project(... VERSION)` and `PAPERBOAT_PRERELEASE`) is `package.json`'s, and a release tag is both | CI (Protocol types current); `release.yml` with the tag; after a version bump |
| `nan_lint.py [--self-test]` | the NaN rule (#255): the run core (what builds for WebAssembly) never reads a NaN's sign or payload (`signbit`, `copysign`, bit casts, `memcpy`, `std::hash<double>`, printf of a double, `"-nan"`); `// nan-ok: <why>` allows one use | CI (Protocol types current) |
| `pack.sh <folder> [<build>]` | the release tarball's folder | release.yml |
| `check_bundle.py` | no optional toolkit in a release artifact | `--help` |
| `package_station.py` | pack and verify a station package (.pst); packs a station's module (`station.wasm`, with its `station.wasm.json`), never one built from older sources, and names it in `PACKAGE.json`'s `module` (#256) | `--help` |
| `sandbox.sh -- <command>...` | a command against a private podman store, paperboatd (`PAPERBOAT_RUNTIME_DIR`), `PAPERBOAT_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, `TMPDIR` and `HOME` (new hubs' `~/Documents/paperboat`, `XDG_DOCUMENTS_DIR`): the sandbox you are in, else this checkout's own in `~/.cache/pbs/<id>`, with its `XDG_RUNTIME_DIR` in `/run/user/<uid>/pb-sandbox` (paperboat's `scripts/sandbox.sh`, kept the same) | `npm test`, `npm run e2e` and `test.sh` run in it; a test that starts paperboatd refuses to run outside one (`sandbox.sh --check`) |
| `sandbox-test.sh` | the guard's own test: with nothing set, `--check` refuses and `--` makes a sandbox where nothing is yours | `npm test` (`web/test/sandbox.test.ts`) |
