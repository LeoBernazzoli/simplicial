<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/banner-dark.webp">
    <img src=".github/readme/banner-light.webp" width="411" alt="Paperboat Simplicial">
  </picture>
</h1>

Visual flow, station and block-diagram simulation: a C++20/Python/Julia engine, a web UI and toolkits ([simplicial-toolkit-*](https://github.com/paperboatlab?q=simplicial-toolkit)). Part of [Paperboat](https://github.com/paperboatlab/paperboat).

**Status:** being rebuilt from the ground up on the new platform ([paperboat](https://github.com/paperboatlab/paperboat): runtimes in containers; [paperboat-ui](https://github.com/paperboatlab/paperboat-ui): the rebrand). The previous version is the private `paperboat-legacy` (engine and `apps/web`).

**Docs:** <https://paperboatlab.org/apps/simplicial/> (sources in [`docs/`](docs/))

**Docs fixes after a release:** the site's default docs come from the `release` branch: the latest release tag,
plus docs fixes for it. A fix for the released version is a PR against `release`, and lands on `main` too. Docs for
what is on `main` but not released stay on `main`, and no code goes on `release`. At each release, `release` moves to
the new tag. The routine: [Release branches](https://github.com/paperboatlab/paperboatlab.github.io#release-branches-docs-fixes-after-a-release).

## Install

```sh
paperboat app install simplicial
paperboat app open simplicial ~/flows       # or: bin/simplicial ~/flows --port 30471
```

From a checkout (the engine built in `engine/build`, the page in `web/dist`): `paperboat app install simplicial --from .`.
Pushing a tag `v<version>` (package.json's) publishes the release `app install` downloads ([release.yml](.github/workflows/release.yml), Linux x86_64).
The release runs on Linux x86_64 with Ubuntu 24.04, Fedora 40 or newer (glibc 2.39 and the system's libstdc++,
GLIBCXX 3.4.33); there is no macOS or Windows release yet. Optional toolkits (`simplicial toolkit install control`)
install per user, in `$PAPERBOAT_HOME/toolkits`, as plugins the scratchpad loads after a restart: building one needs
CMake and a C++ compiler, and the install says which is missing, and the command that installs it here, before it
changes anything.
From the next release after 0.2.0, packing a C++ station (`paperboat pack`) builds its module in Paperboat's build
image when it is missing or stale: that needs podman or docker, and no CMake or compiler on the host; without either,
pack refuses and says to install podman ([Writing a station](docs/stations.rst)).

## The page

```sh
npm ci
npm run build       # web/dist/; npm run dev rebuilds on change
```

Serve `web/dist/` and open it with `?station=ws://localhost:<port>` (a station started with
`engine/build/scratchpad/paperboat-scratchpad --port <port>`). Its layout: [ARCHITECTURE.md](ARCHITECTURE.md).

## Check

```sh
scripts/build.sh -DPAPERBOAT_BUILD_TESTS=ON && scripts/test.sh   # the engine (scripts/README.md: what CI runs)
npm run typecheck && npm test
npm run e2e         # open, edit, save, reopen, bind variables, run in a headless Chromium; needs engine/build and web/dist
```

[ci.yml](.github/workflows/ci.yml) builds and tests the engine, runs the e2e on it, checks the protocol types and checks the page on every pull request; `check` on a bare host runs when a pull request touches the engine, CMake or packaging, and on main and nightly. Each step is a script in [scripts/](scripts/README.md).

## Licence

GNU General Public License version 3 (see [LICENSE](LICENSE)).
