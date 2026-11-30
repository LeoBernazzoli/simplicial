# scripts

What CI runs, runnable locally with the same flags. Builds and tests are niced (`nice -n 15`) and use two jobs
unless `JOBS` says otherwise (CI sets `JOBS=4`). A build goes through ccache when it is installed.

| script | what | when |
| --- | --- | --- |
| `build.sh [<cmake args>]` | configure and build the engine into `engine/build` (`BUILD_DIR`, `BUILD_TYPE`, `TARGET`) | before the tests or the e2e: `scripts/build.sh -DPAPERBOAT_BUILD_TESTS=ON` |
| `test.sh [<ctest args>]` | the engine's tests (ctest) | after `build.sh -DPAPERBOAT_BUILD_TESTS=ON` |
| `check_bare_host.sh` | `check` on a bare Fedora host: no websockets or jsonschema, the protocol's conformance, a new C++ station | in `fedora:43` (CI); it fails on a machine with either module |
| `changed.sh <name>=<paths>...` | whether a group of paths changed since the base (`BASE`), as `<name>=true\|false` | CI's `Changed paths`: what a pull request must run |
| `check_workflows.py` | every workflow parses as YAML and has jobs | CI (Protocol types current); before you push a workflow change |
| `pack.sh <folder> [<build>]` | the release tarball's folder | release.yml |
| `check_bundle.py` | no optional toolkit in a release artifact | `--help` |
| `package_station.py` | pack and verify a station package (.pst) | `--help` |
