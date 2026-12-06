#!/usr/bin/env bash
# usage: scripts/wasm_toolchain.sh [<dir>] : download the pinned WebAssembly toolchain (#255) into <dir>
# (WASM_TOOLS, default ~/.cache/simplicial-wasm), check each archive's sha256, unpack it, and print
#   WASI_SDK_PREFIX=<dir>/wasi-sdk-34.0-<arch>-linux
#   WASMTIME=<dir>/wasmtime-v48.0.11-<arch>-linux/wasmtime
# and, with WITH_C_API=1, Wasmtime's C API (what a host embeds; the station module's test host links it, #256)
#   WASMTIME_C_API=<dir>/wasmtime-v48.0.11-<arch>-linux-c-api
# for `eval` or $GITHUB_ENV. Linux x86_64 and arm64. Until paperboat's build image (paperboat#300) carries them.
set -euo pipefail
dir=${1:-${WASM_TOOLS:-$HOME/.cache/simplicial-wasm}}
WASI_SDK_VERSION=34.0
WASMTIME_VERSION=48.0.11
case "$(uname -m)" in
  x86_64)
    sdk_arch=x86_64 wt_arch=x86_64
    sdk_sha=b761e3a0721dbae9c09a0059e5fdb2bf917d1b4a8a7b430fb3b5aafb0984b2c4
    wt_sha=662d75719d9619feb70f4b365592c195dc9f62adf9707d4c7f10b0feac938192
    capi_sha=e19c436df3926a5e7010fd2540e21e6d6d6e4542278bb4e8a332c8020844b8b6 ;;
  aarch64 | arm64)
    sdk_arch=arm64 wt_arch=aarch64
    sdk_sha=f7e243dff54d60bcc576e94d6166b69f410f2500ae4a9ceef34315be10e77971
    wt_sha=b849d6f371f4affed3e2ad81183dfa0ce15db71e6fdf5f1c0c65f46cd0854ec7
    capi_sha=38131da38244a637381e984a5423272f0049a89c0153cfd5e13ceee057d017b4 ;;
  *) echo "wasm_toolchain.sh: no pinned toolchain for $(uname -m)" >&2; exit 1 ;;
esac
[ "$(uname -s)" = Linux ] || { echo "wasm_toolchain.sh: Linux only" >&2; exit 1; }
sdk=wasi-sdk-$WASI_SDK_VERSION-$sdk_arch-linux
wt=wasmtime-v$WASMTIME_VERSION-$wt_arch-linux
mkdir -p "$dir"

# fetch <url> <file> <sha256> <tree>: download the archive once and keep it; check it against the pin on every run
# (a cache restores it); unpack it only when its tree is missing. An archive that fails its check is removed.
fetch() {
  local url=$1 file=$dir/$2 sha=$3 tree=$dir/$4
  if [ ! -f "$file" ]; then
    curl -sSfL --retry 3 -o "$file.part" "$url"
    mv "$file.part" "$file"
  fi
  if ! echo "$sha  $file" | sha256sum -c --quiet - >&2; then
    rm -f "$file"
    echo "wasm_toolchain.sh: $url: sha256 differs from the pinned one" >&2
    exit 1
  fi
  [ -d "$tree" ] || tar -xf "$file" -C "$dir"
}
fetch "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${WASI_SDK_VERSION%%.*}/$sdk.tar.gz" "$sdk.tar.gz" "$sdk_sha" "$sdk"
fetch "https://github.com/bytecodealliance/wasmtime/releases/download/v$WASMTIME_VERSION/$wt.tar.xz" "$wt.tar.xz" "$wt_sha" "$wt"
if [ "${WITH_C_API:-0}" = 1 ]; then
  fetch "https://github.com/bytecodealliance/wasmtime/releases/download/v$WASMTIME_VERSION/$wt-c-api.tar.xz" "$wt-c-api.tar.xz" "$capi_sha" "$wt-c-api"
fi
echo "WASI_SDK_PREFIX=$dir/$sdk"
echo "WASMTIME=$dir/$wt/wasmtime"
if [ "${WITH_C_API:-0}" = 1 ]; then
  echo "WASMTIME_C_API=$dir/$wt-c-api"
fi
