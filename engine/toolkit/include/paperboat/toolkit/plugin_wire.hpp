#pragma once

// The toolkit plugin ABI's wire format (paperboat/plugin.h, simplicial#412): what a host and a plugin module write
// into each other's buffers. The same code on both sides, so a value read is the value written.
//
//   u8, u32, u64, f64   little-endian (WebAssembly's, and every platform paperboat runs on)
//   text                u32 size, then UTF-8
//   list                u32 count, then its items
//   value               u8 tag: 0 number (f64), 1 vector (f64 list), 2 table (list of f64 lists), 3 text
//   values              list of (text id, value), in id order
//   config              list of (text key, text value)
//   context             f64 t, f64 dt, text node, u8 flags (1 minor, 2 stop asked for), text list keys down
//
// A Handle never crosses (ABI 1): writing one throws. A reader that runs past its buffer, or meets a tag it doesn't
// know, throws std::invalid_argument.
//
// The catalog is JSON: template_json gives every field a Template's BlockDef has, so a template read back
// (template_from_json) shows and checks as the toolkit's own. Its make, make_step and check stay the host's to set.

#include <bit>
#include <cstdint>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#include <nlohmann/json.hpp>

#include "paperboat/toolkit/block.hpp"
#include "paperboat/toolkit/registry.hpp"

namespace paperboat::toolkit::plugin_wire {

static_assert(std::endian::native == std::endian::little, "the plugin wire format is little-endian");

// A Handle (an image, a mesh) can't cross into or out of a plugin module.
struct Unsupported : std::invalid_argument {
  using std::invalid_argument::invalid_argument;
};

class Writer {
 public:
  void u8(std::uint8_t v) { bytes_.push_back(static_cast<char>(v)); }
  void u32(std::uint32_t v) { raw(&v, sizeof v); }
  void u64(std::uint64_t v) { raw(&v, sizeof v); }
  void f64(double v) { raw(&v, sizeof v); }
  void text(std::string_view v);
  void f64s(std::span<const double> v);
  void texts(const std::vector<std::string>& v);
  void value(const Value& v);
  void values(const Values& v);
  void config(const Config& v);
  void context(const Context& ctx);
  const std::string& bytes() const { return bytes_; }
  std::string take() { return std::move(bytes_); }

 private:
  void raw(const void* p, std::size_t n) { bytes_.append(static_cast<const char*>(p), n); }
  std::string bytes_;
};

// A Context as it crosses: what a module rebuilds its block's Context from.
struct ContextData {
  double t = 0;
  double dt = 0;
  std::string node;
  bool minor = false;
  bool stop = false;
  KeySet keys;
};

class Reader {
 public:
  Reader(const void* data, std::size_t size) : p_(static_cast<const unsigned char*>(data)), end_(p_ + size) {}
  explicit Reader(std::string_view bytes) : Reader(bytes.data(), bytes.size()) {}
  std::uint8_t u8();
  std::uint32_t u32();
  std::uint64_t u64();
  double f64();
  std::string text();
  std::vector<double> f64s();
  std::vector<std::string> texts();
  Value value();
  Values values();
  Config config();
  ContextData context();
  bool done() const { return p_ == end_; }

 private:
  void raw(void* out, std::size_t n);
  std::uint32_t count(std::size_t least_each);  // a list's count, refused when the rest can't hold that many
  const unsigned char* p_;
  const unsigned char* end_;
};

nlohmann::json def_json(const BlockDef& def);
BlockDef def_from_json(const nlohmann::json& j);

// {"name", "def", "config", "extendable", "abstract", "checks", "makes": "block" | "step" | ""}
nlohmann::json template_json(const Template& t);
// The template as data: no make, make_step or check (the host's proxies set them, as "makes" and "checks" say).
Template template_from_json(const nlohmann::json& j);

}  // namespace paperboat::toolkit::plugin_wire
