#pragma once

// A toolkit's WebAssembly plugin, loaded (simplicial#412): <name>.plugin.wasm in Wasmtime, its templates in a registry,
// each instance made and run in the module (paperboat/plugin.h). The host side; the module side is
// plugin_module.cpp. Native only (paperboat::toolkit_host), and only in a build with Wasmtime (PAPERBOAT_WASMTIME).
//
// The module runs as a station module does (paperboat#301's engine): exceptions on, no relaxed SIMD, no threads, NaN
// canonicalisation off, 1 GiB of linear memory. Its WASI has stderr and the folders WasmFiles names, at their own paths
// (a file param reaches a block as an absolute path): nothing else of the machine. A module compiles once per machine:
// its code is kept in paperboat's precompile cache (module_cache.hpp), which later loads read.

#include <filesystem>
#include <string>
#include <vector>

#include "paperboat/toolkit/registry.hpp"

namespace paperboat::toolkit {

struct WasmFiles {
  std::vector<std::filesystem::path> read;   // read-only: a station's folder
  std::vector<std::filesystem::path> write;  // read-write: its output/
};

// This build can load WebAssembly plugins (it has Wasmtime).
bool wasm_plugins_available();
// The Wasmtime it has ("48.0.11"), as the precompile cache keys its .cwasm files; "" without one.
std::string wasmtime_version();

// Loads `wasm` and adds its templates to `registry`, skipping a template the registry has already. Returns the names
// added. The module stays loaded for the life of the process, as a native plugin does. Throws std::runtime_error saying
// why it can't (no Wasmtime in this build, not a plugin module, another plugin ABI, a catalog ABI 1 can't carry).
std::vector<std::string> load_wasm_plugin(Registry& registry, const std::filesystem::path& wasm,
                                          const WasmFiles& files = {});

// Loads `wasm` and reads its catalog, as load_wasm_plugin does, then lets it go: the names of the templates it has.
// `toolkit install` asks it of a plugin before it installs it. Throws as load_wasm_plugin does.
std::vector<std::string> check_wasm_plugin(const std::filesystem::path& wasm);

}  // namespace paperboat::toolkit
