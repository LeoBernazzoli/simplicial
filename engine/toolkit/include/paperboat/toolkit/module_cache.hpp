#pragma once

// Paperboat's precompile cache (paperboat's docs/runtime.md, "The precompile cache"), read and written by the same
// rules: a WebAssembly module's machine code, compiled by Wasmtime once per machine and kept as
//   <PAPERBOAT_HOME>/cache/modules/<wasmtime version>/<cpu>/<sha256 of the module>.cwasm
// so a toolkit's plugin (simplicial#412) compiles on its first load and later loads read it. paperboat-station and
// JulixBase share the files; `paperboat runtime prune` removes the unused ones. A port of paperboat's
// module_cache.cpp: the two projects can't link each other's libraries (their CMake names collide). No Wasmtime here;
// wasm_plugin.cpp compiles and loads through it.

#include <filesystem>
#include <optional>
#include <string>
#include <string_view>

namespace paperboat::toolkit {

// FIPS 180-4 SHA-256, as lowercase hex
std::string sha256_hex(std::string_view data);

namespace module_cache {

namespace fs = std::filesystem;

fs::path root();  // <PAPERBOAT_HOME>/cache/modules

// "<arch>-<16 hex>": the architecture and the first 16 hex of the SHA-256 of what the CPU offers (its words sorted,
// once each, one space between): a home two machines share keeps a .cwasm for each
std::string cpu();
std::string cpu_key(std::string_view arch, std::string_view features);
// Linux's /proc/cpuinfo: the first processor's "flags" (x86) or "Features" (arm64) line; "" when it has neither
std::string cpu_features(std::string_view cpuinfo);

struct Key {
  std::string wasmtime;  // Wasmtime's version: another version's .cwasm never loads
  std::string cpu;       // cpu()
  std::string sha256;    // the module's bytes
};
Key key(std::string_view module, std::string_view wasmtime);  // this machine's key for a module's bytes

fs::path file(const fs::path& root, const Key& k);  // throws on a key that isn't a version, a cpu() and a SHA-256

// A .cwasm is this header, then Wasmtime's bytes (the payload). ASCII lines, the last one empty:
//   paperboat-cwasm 1 / wasmtime <version> / cpu <cpu> / module <sha256> / payload <sha256> / bytes <size> / (empty)
std::string header(const Key& k, std::string_view payload);
// The payload of a .cwasm file's bytes when its header is exactly header(k, payload); nothing otherwise
std::optional<std::string_view> payload(std::string_view file, const Key& k);

// k's payload, its header checked, the file marked used now; nothing when there is none, or when it or a folder up to
// root isn't this user's alone (`refused` set when there is a file but it isn't k's, whole)
std::optional<std::string> load(const fs::path& root, const Key& k, bool* refused = nullptr);
// header(k, cwasm) and cwasm, written to a new temp file beside it (0600, synced), then renamed over it; folders 0700.
// Throws when it can't, leaving no file of its own
fs::path store(const fs::path& root, const Key& k, std::string_view cwasm);
void forget(const fs::path& root, const Key& k);  // one Wasmtime refused, before it is stored again

}  // namespace module_cache
}  // namespace paperboat::toolkit
