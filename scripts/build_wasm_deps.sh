#!/usr/bin/env bash
# usage: scripts/build_wasm_deps.sh <prefix> <dependency>... : build the optional toolkits' dependencies for
# wasm32-wasip1 as static libraries and install them under <prefix> (paperboat#392), where a toolkit's CMake finds them
# (find_package) when scripts/build_wasm_toolkits.sh builds it against the WebAssembly SDK in that prefix:
#   osqp    OSQP 1.0.0 and the QDLDL it builds (the optimization toolkit's)
#   opencv  OpenCV 4.12.0's core, imgproc and imgcodecs, with its own zlib, libpng and libjpeg-turbo for PNG and JPEG
#           (the opencv toolkit's): no threads, no SIMD intrinsics, no other codec, video or window
#   nlopt   NLopt 2.11.0 (the optimization toolkit's nonlinear problems, SLSQP for constrained ones; paperboat#392)
# Every download is pinned by sha256. Built with the run core's flags (no contraction, exceptions in the new
# encoding; setjmp/longjmp, which libpng and OpenCV's codecs use, on the same exception handling), without this
# machine's paths. The toolchain is WASI_SDK_PREFIX's, else scripts/wasm_toolchain.sh's. Downloads and builds in
# engine/build/wasm-deps (BUILD_DIR). Niced, two jobs (JOBS). OFFLINE: a command the configure, build and install run
# in after the downloads (`unshare -rn`, so they can't reach the network).
set -euo pipefail
[ $# -ge 2 ] || { sed -n '2,11p' "$0" >&2; exit 2; }
prefix=$(mkdir -p "$1" && cd "$1" && pwd)
shift
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."
if [ -z "${WASI_SDK_PREFIX:-}" ]; then
  eval "$(scripts/wasm_toolchain.sh)"
  export WASI_SDK_PREFIX
fi
top=$(mkdir -p "${BUILD_DIR:-engine/build/wasm-deps}" && cd "${BUILD_DIR:-engine/build/wasm-deps}" && pwd)
jobs=${JOBS:-2}
read -ra offline <<< "${OFFLINE:-}"
export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja}

# fetch <url> <file> <sha256>: download once into $top, check the pin every time, unpack into a fresh $top/src/<file>
fetch() {
  local url=$1 file=$top/$2 sha=$3
  if [ ! -f "$file" ]; then
    curl -sSfL --retry 3 -o "$file.part" "$url"
    mv "$file.part" "$file"
  fi
  echo "$sha  $file" | sha256sum -c --quiet - >&2 || { rm -f "$file"; echo "build_wasm_deps.sh: $2 isn't the pinned download" >&2; exit 1; }
  rm -rf "$top/src/$2" && mkdir -p "$top/src/$2"
  tar -xzf "$file" -C "$top/src/$2" --strip-components=1
}

# What every dependency is compiled with: the run core's flags, and its sources, build tree and the SDK under fixed
# names, so the libraries (and a module) don't depend on where they were built.
flags() {  # flags <name>
  echo "-ffp-contract=off -mllvm -wasm-use-legacy-eh=false -mllvm -wasm-enable-sjlj -ffile-prefix-map=$top/src=/paperboat/deps/src -ffile-prefix-map=$top/build=/paperboat/deps/build -ffile-prefix-map=$WASI_SDK_PREFIX=/wasi-sdk"
}
toolchain=(-DCMAKE_TOOLCHAIN_FILE="$WASI_SDK_PREFIX/share/cmake/wasi-sdk-p1.cmake" -DWASI_SDK_PREFIX="$WASI_SDK_PREFIX"
           -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$prefix" -DBUILD_SHARED_LIBS=OFF)
configure() {  # configure <name> <cmake args>...
  local name=$1
  shift
  rm -rf "$top/build/$name"
  nice -n 15 "${offline[@]}" cmake -S "$top/src/$name.tar.gz" -B "$top/build/$name" "${toolchain[@]}" "$@" >&2
}
make_install() {  # make_install <name>
  nice -n 15 "${offline[@]}" cmake --build "$top/build/$1" --parallel "$jobs" >&2
  nice -n 15 "${offline[@]}" cmake --install "$top/build/$1" >&2
}

for dep in "$@"; do
  case "$dep" in
    osqp)
      fetch https://github.com/osqp/osqp/archive/refs/tags/v1.0.0.tar.gz osqp.tar.gz \
        dd6a1c2e7e921485697d5e7cdeeb043c712526c395b3700601f51d472a7d8e48
      fetch https://github.com/osqp/qdldl/archive/refs/tags/v0.1.8.tar.gz qdldl.tar.gz \
        ecf113fd6ad8714f16289eb4d5f4d8b27842b6775b978c39def5913f983f6daa
      # QDLDL from the pinned download, not the git tag OSQP's CMake would fetch; no Ctrl-C (signals): the host stops a run
      configure osqp -DCMAKE_C_FLAGS="$(flags)" -DFETCHCONTENT_SOURCE_DIR_QDLDL="$top/src/qdldl.tar.gz" \
        -DFETCHCONTENT_FULLY_DISCONNECTED=ON -DOSQP_BUILD_SHARED_LIB=OFF -DOSQP_BUILD_STATIC_LIB=ON \
        -DOSQP_BUILD_DEMO_EXE=OFF -DOSQP_BUILD_UNITTESTS=OFF -DOSQP_ENABLE_PRINTING=ON -DOSQP_ENABLE_INTERRUPT=OFF
      make_install osqp
      ;;
    opencv)
      fetch https://github.com/opencv/opencv/archive/refs/tags/4.12.0.tar.gz opencv.tar.gz \
        44c106d5bb47efec04e531fd93008b3fcd1d27138985c5baf4eafac0e1ec9e9d
      # git, as the build image has no patch; outside any repository (this checkout's would take the paths as its own)
      GIT_CEILING_DIRECTORIES="$top/src" git -C "$top/src/opencv.tar.gz" apply -p1 "$here/wasm/opencv-4.12.0-wasi.patch"
      # WASI has no signals, mmap, process clocks or getpid: wasi-libc's emulations, link-time stubs nothing calls here
      emulated="-D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_MMAN -D_WASI_EMULATED_PROCESS_CLOCKS -D_WASI_EMULATED_GETPID"
      configure opencv -DCMAKE_C_FLAGS="$(flags) -mexception-handling $emulated" \
        -DCMAKE_CXX_FLAGS="$(flags) -fwasm-exceptions $emulated" \
        -DBUILD_LIST=core,imgproc,imgcodecs -DWITH_PTHREADS_PF=OFF -DCV_ENABLE_INTRINSICS=OFF -DCPU_BASELINE= -DCPU_DISPATCH= \
        -DWITH_IPP=OFF -DWITH_ITT=OFF -DWITH_OPENCL=OFF -DWITH_EIGEN=OFF -DWITH_LAPACK=OFF -DWITH_PROTOBUF=OFF -DWITH_ADE=OFF \
        -DWITH_JPEG=ON -DBUILD_JPEG=ON -DWITH_PNG=ON -DBUILD_PNG=ON -DBUILD_ZLIB=ON -DWITH_TIFF=OFF -DWITH_WEBP=OFF \
        -DWITH_OPENJPEG=OFF -DWITH_JASPER=OFF -DWITH_OPENEXR=OFF -DWITH_AVIF=OFF -DWITH_IMGCODEC_HDR=OFF \
        -DWITH_IMGCODEC_SUNRASTER=OFF -DWITH_IMGCODEC_PXM=OFF -DWITH_IMGCODEC_PFM=OFF -DWITH_GTK=OFF -DWITH_QT=OFF \
        -DWITH_FFMPEG=OFF -DWITH_GSTREAMER=OFF -DWITH_V4L=OFF -DWITH_1394=OFF -DBUILD_TESTS=OFF -DBUILD_PERF_TESTS=OFF \
        -DBUILD_EXAMPLES=OFF -DBUILD_opencv_apps=OFF -DBUILD_JAVA=OFF -DBUILD_opencv_python3=OFF \
        -DOPENCV_GENERATE_PKGCONFIG=OFF -DBUILD_INFO_SKIP_TIMESTAMP=ON -DINSTALL_CREATE_DISTRIB=OFF
      # cv::getBuildInformation() names the machine, its paths and the checkout's commit: a fixed text instead, so
      # the library (and a module that links it) doesn't depend on where or when it was built
      printf '"OpenCV 4.12.0: core, imgproc and imgcodecs (PNG, JPEG) for wasm32-wasip1, no threads, no intrinsics (paperboat#392)\\n"\n' \
        > "$top/build/opencv/modules/core/version_string.inc"
      make_install opencv
      ;;
    nlopt)
      fetch https://github.com/stevengj/nlopt/archive/refs/tags/v2.11.0.tar.gz nlopt.tar.gz \
        53e552d83e9294d67db37f0f4a23f15933a9ef698485301a18b98b40004cf0de
      # the library only (its C++ algorithms, StoGO and AGS, with exceptions in the run core's encoding), no bindings
      configure nlopt -DCMAKE_C_FLAGS="$(flags)" -DCMAKE_CXX_FLAGS="$(flags) -fwasm-exceptions" \
        -DNLOPT_PYTHON=OFF -DNLOPT_OCTAVE=OFF -DNLOPT_MATLAB=OFF -DNLOPT_GUILE=OFF -DNLOPT_JAVA=OFF -DNLOPT_SWIG=OFF \
        -DNLOPT_FORTRAN=OFF -DNLOPT_TESTS=OFF
      make_install nlopt
      ;;
    *) echo "build_wasm_deps.sh: no recipe for $dep (osqp, opencv, nlopt)" >&2; exit 2 ;;
  esac
done
