#include "paperboat/toolkit/plugin.hpp"

#include <cstdlib>
#include <algorithm>
#include <exception>
#include <set>

#include "paperboat/toolkit/self.hpp"
#include "paperboat/toolkit/platform.hpp"
#include "paperboat/toolkit/wasm_plugin.hpp"

#if defined(_WIN32)
#include <windows.h>
#else
#include <dlfcn.h>
#endif

namespace paperboat::toolkit {
namespace {

namespace fs = std::filesystem;

#if defined(_WIN32)
constexpr std::string_view kPrefix = "paperboat_plugin_", kExt = ".dll";
constexpr char kSep = ';';
#elif defined(__APPLE__)
constexpr std::string_view kPrefix = "libpaperboat_plugin_", kExt = ".dylib";
constexpr char kSep = ':';
#else
constexpr std::string_view kPrefix = "libpaperboat_plugin_", kExt = ".so";
constexpr char kSep = ':';
#endif

using AbiFn = const char* (*)();
using RegisterFn = void (*)(Registry&);

// Opens a library and finds the plugin's two symbols; the handle is never closed (the registry's
// templates call into it).
bool open(const fs::path& path, AbiFn& abi, RegisterFn& reg, std::string& error) {
#if defined(_WIN32)
  HMODULE h = LoadLibraryW(path.wstring().c_str());
  if (!h) {
    error = "cannot load (error " + std::to_string(GetLastError()) + ")";
    return false;
  }
  abi = reinterpret_cast<AbiFn>(GetProcAddress(h, "paperboat_plugin_abi"));
  reg = reinterpret_cast<RegisterFn>(GetProcAddress(h, "paperboat_plugin_register"));
#else
  void* h = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
  if (!h) {
    const char* e = dlerror();
    error = e ? e : "cannot load";
    return false;
  }
  abi = reinterpret_cast<AbiFn>(dlsym(h, "paperboat_plugin_abi"));
  reg = reinterpret_cast<RegisterFn>(dlsym(h, "paperboat_plugin_register"));
#endif
  if (!abi || !reg) {
    error = "not a paperboat plugin (no paperboat_plugin_abi / paperboat_plugin_register)";
    return false;
  }
  return true;
}

constexpr std::string_view kWasmExt = ".plugin.wasm";  // <name>.plugin.wasm, a WebAssembly plugin (simplicial#412)

// The plugin files under `dir`, up to three levels down (<dir>/<name>/lib/<file>): native libraries and WebAssembly
// modules.
void find(const fs::path& dir, std::vector<fs::path>& native, std::vector<fs::path>& wasm) {
  std::error_code ec;
  if (!fs::is_directory(dir, ec)) return;
  fs::recursive_directory_iterator it(dir, fs::directory_options::skip_permission_denied, ec), end;
  for (; !ec && it != end; it.increment(ec)) {
    if (it.depth() > 2) it.disable_recursion_pending();
    const std::string file = it->path().filename().string();
    if (!it->is_regular_file(ec)) continue;
    if (file.starts_with(kPrefix) && file.ends_with(kExt)) native.push_back(it->path());
    else if (file.size() > kWasmExt.size() && file.ends_with(kWasmExt)) wasm.push_back(it->path());
  }
}

std::string wasm_name(const fs::path& path) {
  const std::string file = path.filename().string();
  return file.substr(0, file.size() - kWasmExt.size());
}

}  // namespace

std::vector<fs::path> plugin_dirs() {
  std::vector<fs::path> dirs;
  if (const char* v = std::getenv("PAPERBOAT_TOOLKIT_PATH"); v && *v) {
    std::string s = v;
    for (std::size_t from = 0, to; from <= s.size(); from = to + 1) {
      to = s.find(kSep, from);
      if (to == std::string::npos) to = s.size();
      if (to > from) dirs.emplace_back(s.substr(from, to - from));
    }
  }
  dirs.push_back(paperboat_home() / "toolkits");
  if (const fs::path exe = platform::exe_path(); !exe.empty()) {
    std::error_code ec;
    for (fs::path p = exe.parent_path(); !p.empty() && p != p.root_path(); p = p.parent_path()) {
      if (fs::is_regular_file(p / "CMakeCache.txt", ec)) {  // a build tree: <build>/toolkit/<name>/
        dirs.push_back(p / "toolkit");
        break;
      }
    }
    dirs.push_back(exe.parent_path().parent_path() / "lib" / "paperboat" / "plugins");
  }
  return dirs;
}

std::vector<PluginLoad> load_plugins(Registry& registry, const std::vector<fs::path>& dirs, const WasmFiles& files) {
  std::vector<fs::path> native, wasm;
  for (const auto& d : dirs) find(d, native, wasm);
  std::vector<PluginLoad> out;
  std::set<std::string> seen;
  const auto have = registry.packages();
  // A toolkit's WebAssembly plugin first (simplicial#412): its native plugin, if it has one too, is the fallback.
  std::set<std::string> wasm_failed;
  for (const auto& path : wasm) {
    PluginLoad r;
    r.path = path;
    r.name = wasm_name(path);
    r.wasm = true;
    if (seen.contains(r.name)) continue;  // an earlier directory has it
    if (std::ranges::find(have, r.name) != have.end()) {
      seen.insert(r.name);
      continue;  // linked in, or registered already
    }
    if (!wasm_plugins_available()) continue;  // this build loads its native plugin, if any
    try {
      load_wasm_plugin(registry, path, files);
      r.ok = true;
      seen.insert(r.name);
    } catch (const std::exception& e) {
      r.message = e.what();
      wasm_failed.insert(r.name);
    }
    out.push_back(std::move(r));
  }
  for (const auto& path : native) {
    PluginLoad r;
    r.path = path;
    r.name = path.stem().string().substr(kPrefix.size());
    if (!seen.insert(r.name).second) continue;  // an earlier directory has it, or its WebAssembly plugin loaded
    if (std::ranges::find(have, r.name) != have.end()) continue;  // linked in, or registered already
    AbiFn abi = nullptr;
    RegisterFn reg = nullptr;
    if (!open(path, abi, reg, r.message)) {
      out.push_back(std::move(r));
      continue;
    }
    if (const std::string theirs = abi(); theirs != PAPERBOAT_PLUGIN_ABI) {
      r.message = "built for " + theirs + ", this is " + PAPERBOAT_PLUGIN_ABI +
                  "; rebuild it: simplicial toolkit update " + r.name;
      out.push_back(std::move(r));
      continue;
    }
    try {
      reg(registry);
      r.ok = true;
    } catch (const std::exception& e) {
      r.message = std::string("failed to register: ") + e.what();
    }
    if (r.ok && wasm_failed.contains(r.name))  // the native plugin stands in for the WebAssembly one that failed
      for (auto& l : out)
        if (l.wasm && l.name == r.name) l.message += "; its native plugin loaded instead";
    out.push_back(std::move(r));
  }
  return out;
}

}  // namespace paperboat::toolkit
