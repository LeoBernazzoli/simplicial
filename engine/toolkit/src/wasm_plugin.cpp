#include "paperboat/toolkit/wasm_plugin.hpp"

#include <stdexcept>

namespace paperboat::toolkit {
namespace {
thread_local const std::filesystem::path* g_opened = nullptr;
}  // namespace

OpenedFolder::OpenedFolder(std::filesystem::path folder) : folder_(std::move(folder)), outer_(g_opened) {
  g_opened = &folder_;
}
OpenedFolder::~OpenedFolder() { g_opened = outer_; }
const std::filesystem::path* OpenedFolder::current() { return g_opened; }
}  // namespace paperboat::toolkit

#if defined(PAPERBOAT_HAS_WASMTIME)

#include <wasi.h>
#include <wasm.h>
#include <wasmtime.h>

#include <algorithm>
#include <array>
#include <cstring>
#include <fstream>
#include <initializer_list>
#include <iterator>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string_view>
#include <vector>

#include "paperboat/plugin.h"
#include "paperboat/toolkit/module_cache.hpp"
#include "paperboat/toolkit/plugin_wire.hpp"

namespace paperboat::toolkit {
namespace {

namespace fs = std::filesystem;
namespace wire = plugin_wire;
using json = nlohmann::json;

constexpr int64_t kMemory = int64_t(1) << 30;  // a station module's limit (paperboat's module_cache::kStationMemory)

std::string message_of(wasmtime_error_t* error, wasm_trap_t* trap) {
  wasm_byte_vec_t text;
  if (error) {
    wasmtime_error_message(error, &text);
    wasmtime_error_delete(error);
  } else {
    wasm_trap_message(trap, &text);
    wasm_trap_delete(trap);
  }
  std::string out(text.data, text.size);
  wasm_byte_vec_delete(&text);
  return out;
}

// One engine per process, configured as the station host's (paperboat#301).
wasm_engine_t* engine() {
  static wasm_engine_t* e = [] {
    wasm_config_t* config = wasm_config_new();
    wasmtime_config_wasm_relaxed_simd_set(config, false);
    wasmtime_config_wasm_relaxed_simd_deterministic_set(config, true);
    wasmtime_config_wasm_threads_set(config, false);
    wasmtime_config_shared_memory_set(config, false);
    wasmtime_config_wasm_simd_set(config, true);
    wasmtime_config_cranelift_nan_canonicalization_set(config, false);
    wasmtime_config_wasm_exceptions_set(config, true);
    return wasm_engine_new_with_config(config);
  }();
  return e;
}

wasm_functype_t* functype(std::initializer_list<wasm_valkind_t> params, std::initializer_list<wasm_valkind_t> results) {
  wasm_valtype_vec_t p, r;
  wasm_valtype_vec_new_uninitialized(&p, params.size());
  size_t i = 0;
  for (const auto k : params) p.data[i++] = wasm_valtype_new(k);
  wasm_valtype_vec_new_uninitialized(&r, results.size());
  i = 0;
  for (const auto k : results) r.data[i++] = wasm_valtype_new(k);
  return wasm_functype_new(&p, &r);
}

wasmtime_val_t i32(int32_t v) {
  wasmtime_val_t x;
  x.kind = WASMTIME_I32;
  x.of.i32 = v;
  return x;
}

// `bytes` compiled, through paperboat's precompile cache (module_cache.hpp): its .cwasm when there is one that is this
// module's, this Wasmtime's and this CPU's, whole; else compiled and kept for the next load. A cache that can't be read
// or written only costs the compile.
wasmtime_module_t* compile(const std::string& bytes) {
  const fs::path root = module_cache::root();
  const module_cache::Key k = module_cache::key(bytes, WASMTIME_VERSION);
  bool refused = false;
  if (const auto payload = module_cache::load(root, k, &refused)) {
    wasmtime_module_t* m = nullptr;
    // only a payload whose header matches k (this module, this Wasmtime, this CPU, its own sha256) reaches deserialize
    const auto* code = reinterpret_cast<const uint8_t*>(payload->data());  // nan-ok: bytes
    if (wasmtime_error_t* e = wasmtime_module_deserialize(engine(), code, payload->size(), &m))
      wasmtime_error_delete(e), refused = true;  // another config's: compiled again, below
    else return m;
  }
  wasmtime_module_t* m = nullptr;
  const auto* wasm = reinterpret_cast<const uint8_t*>(bytes.data());  // nan-ok: the module's bytes
  if (wasmtime_error_t* e = wasmtime_module_new(engine(), wasm, bytes.size(), &m))
    throw std::runtime_error("not a WebAssembly module: " + message_of(e, nullptr));
  wasm_byte_vec_t code;
  if (wasmtime_error_t* e = wasmtime_module_serialize(m, &code)) {
    wasmtime_error_delete(e);
    return m;
  }
  try {
    if (refused) module_cache::forget(root, k);
    module_cache::store(root, k, std::string_view(code.data, code.size));
  } catch (const std::exception&) {  // a cache that can't be written: compiled each load instead
  }
  wasm_byte_vec_delete(&code);
  return m;
}

// A loaded plugin module: one store, one instance, its calls one at a time.
class Plugin {
 public:
  Plugin(const fs::path& path, const WasmFiles& files) : name_(path.filename().string()) {
    std::ifstream in(path, std::ios::binary);
    if (!in) throw std::runtime_error("can't read it");
    const std::string bytes{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
    store_.reset(wasmtime_store_new(engine(), nullptr, nullptr));
    context_ = wasmtime_store_context(store_.get());
    wasmtime_store_limiter(store_.get(), kMemory, -1, 1, -1, 1);
    module_.reset(compile(bytes));
    wasi_config_t* wasi = wasi_config_new();
    wasi_config_inherit_stderr(wasi);
    for (const auto& dir : files.read)
      if (fs::is_directory(dir)) wasi_config_preopen_dir(wasi, dir.string().c_str(), dir.string().c_str(), false);
    for (const auto& dir : files.write)
      if (fs::is_directory(dir) && !fs::is_symlink(dir))
        wasi_config_preopen_dir(wasi, dir.string().c_str(), dir.string().c_str(), true);
    check(wasmtime_context_set_wasi(context_, wasi), "WASI");
    linker_.reset(wasmtime_linker_new(engine()));
    check(wasmtime_linker_define_wasi(linker_.get()), "WASI");
    const auto define = [&](std::string_view fn, wasm_functype_t* type, wasmtime_func_callback_t cb) {
      check(wasmtime_linker_define_func(linker_.get(), "paperboat_plugin", 16, fn.data(), fn.size(), type, cb, this,
                                        nullptr),
            "imports");
      wasm_functype_delete(type);
    };
    define("log", functype({WASM_I32, WASM_I32, WASM_I32, WASM_I32}, {}), &Plugin::on_log);
    define("progress", functype({WASM_F64}, {}), &Plugin::on_progress);
    define("metric", functype({WASM_I32, WASM_I32, WASM_I32, WASM_F64, WASM_F64, WASM_I32, WASM_I32}, {}),
           &Plugin::on_metric);
    define("monitor_state", functype({WASM_I32, WASM_F64, WASM_I32, WASM_I32}, {}), &Plugin::on_monitor_state);
    define("set_variable", functype({WASM_I32, WASM_I32, WASM_I32, WASM_I32}, {WASM_I32}), &Plugin::on_set_variable);
    wasm_trap_t* trap = nullptr;
    check(wasmtime_linker_instantiate(linker_.get(), context_, module_.get(), &instance_, &trap),
          "can't instantiate it");
    if (trap) throw std::runtime_error("can't instantiate it: " + message_of(nullptr, trap));
    wasmtime_extern_t memory;
    if (!wasmtime_instance_export_get(context_, &instance_, "memory", 6, &memory) ||
        memory.kind != WASMTIME_EXTERN_MEMORY)
      throw std::runtime_error("not a plugin module (no memory)");
    memory_ = memory.of.memory;
    if (wasmtime_func_t f; find("_initialize", f)) invoke(f, {}, nullptr);
    const bool plugin = find("pb_plugin_abi", abi_) && find("pb_plugin_alloc", alloc_) &&
                        find("pb_plugin_free", free_) && find("pb_plugin_error", error_) &&
                        find("pb_plugin_result", result_) && find("pb_plugin_result_size", result_size_) &&
                        find("pb_plugin_catalog", catalog_) && find("pb_plugin_check", check_) &&
                        find("pb_plugin_make", make_) && find("pb_plugin_call", call_) && find("pb_plugin_drop", drop_);
    if (!plugin) throw std::runtime_error("not a toolkit plugin module (no pb_plugin_* exports)");
    if (wasmtime_func_t f; find("pb_plugin_result_slot", f))
      slot_ = static_cast<uint32_t>(scalar(f, {}));  // one call per op
    const int32_t abi = scalar(abi_, {});
    if (abi != PB_PLUGIN_ABI)
      // nan-ok: ints
      throw std::runtime_error("plugin ABI " + std::to_string(abi) + ", this Simplicial reads ABI " +
                               // nan-ok: ints
                               std::to_string(PB_PLUGIN_ABI) + ": update the toolkit or Simplicial");
  }
  Plugin(const Plugin&) = delete;
  Plugin& operator=(const Plugin&) = delete;

  const std::string& name() const { return name_; }

  json catalog() {
    std::lock_guard lock(mutex_);
    status(scalar(catalog_, {}));
    return json::parse(result());
  }

  void check_def(const std::string& name, const BlockDef& def, const Config& config) {
    wire::Writer w;
    w.text(name);
    w.text(wire::def_json(def).dump());
    w.config(config);
    std::lock_guard lock(mutex_);
    status(with_input(check_, w.bytes(), {}));
  }

  // A handle and what it is (PB_PLUGIN_BLOCK, _NUMERIC, _STEP).
  std::pair<int32_t, int> make(const std::string& name, const Values& params, const Config& config) {
    wire::Writer w;
    w.text(name);
    w.values(params);
    w.config(config);
    std::lock_guard lock(mutex_);
    const int32_t handle = status(with_input(make_, w.bytes(), {}));
    const std::string kind = result();
    return {handle, kind.empty() ? -1 : kind[0]};
  }

  // An op on an instance: its result. `ctx` is the call's, for the callbacks it makes.
  std::string call(int32_t handle, int32_t op, const wire::Writer& in, const Context* ctx = nullptr) {
    std::lock_guard lock(mutex_);
    current_ = ctx;
    struct Clear {
      const Context*& c;
      ~Clear() { c = nullptr; }
    } clear{current_};
    status(with_input(call_, in.bytes(), {handle, op}));
    return result();
  }

  void drop(int32_t handle) noexcept {
    std::lock_guard lock(mutex_);
    try {
      (void)scalar(drop_, {i32(handle)});
    } catch (...) {  // a trapped module keeps what it had
    }
  }

 private:
  void check(wasmtime_error_t* error, const char* what) {
    if (error) throw std::runtime_error(std::string(what) + ": " + message_of(error, nullptr));
  }

  bool find(std::string_view export_name, wasmtime_func_t& out) {
    wasmtime_extern_t item;
    if (!wasmtime_instance_export_get(context_, &instance_, export_name.data(), export_name.size(), &item) ||
        item.kind != WASMTIME_EXTERN_FUNC)
      return false;
    out = item.of.func;
    return true;
  }

  void invoke(wasmtime_func_t& f, std::initializer_list<wasmtime_val_t> args, wasmtime_val_t* result) {
    wasm_trap_t* trap = nullptr;
    wasmtime_error_t* error =
        wasmtime_func_call(context_, &f, args.begin(), args.size(), result, result ? 1 : 0, &trap);
    if (error || trap) throw std::runtime_error("toolkit plugin " + name_ + " stopped: " + message_of(error, trap));
  }

  int32_t scalar(wasmtime_func_t& f, std::initializer_list<wasmtime_val_t> args) {
    wasmtime_val_t r;
    invoke(f, args, &r);
    return r.of.i32;
  }

  uint8_t* memory() { return wasmtime_memory_data(context_, &memory_); }
  size_t memory_size() { return wasmtime_memory_data_size(context_, &memory_); }

  // Bytes the module wrote at `ptr`, `size` long, checked against its memory.
  std::string read(uint32_t ptr, uint32_t size) {
    if (uint64_t(ptr) + size > memory_size())
      throw std::runtime_error("toolkit plugin " + name_ + ": an answer outside its memory");
    return {reinterpret_cast<const char*>(memory()) + ptr, size};  // nan-ok: bytes, as they are
  }

  // Calls f(input, size, ...): the input in the module's buffer, which grows as needed and is kept.
  int32_t with_input(wasmtime_func_t& f, const std::string& bytes, std::initializer_list<int32_t> before) {
    if (bytes.size() > static_cast<uint64_t>(kMemory))
      throw std::runtime_error("toolkit plugin " + name_ + ": an input larger than its memory");
    if (bytes.size() > in_capacity_) {
      if (in_) invoke(free_, {i32(static_cast<int32_t>(in_))}, nullptr);
      const uint32_t want = static_cast<uint32_t>(std::max<size_t>(bytes.size(), 2 * in_capacity_ + 256));
      in_ = static_cast<uint32_t>(scalar(alloc_, {i32(static_cast<int32_t>(want))}));
      if (!in_) throw std::runtime_error("toolkit plugin " + name_ + ": out of memory");
      in_capacity_ = want;
    }
    // where the module said its buffer is, checked against its memory now (it may have grown, never shrinks)
    if (uint64_t(in_) + bytes.size() > memory_size())
      throw std::runtime_error("toolkit plugin " + name_ + ": an input buffer outside its memory");
    if (!bytes.empty()) std::memcpy(memory() + in_, bytes.data(), bytes.size());  // nan-ok: bytes, as they are
    std::array<wasmtime_val_t, 4> args;
    if (before.size() > args.size() - 2) throw std::logic_error("toolkit plugin: too many arguments");
    size_t n = 0;
    for (const int32_t a : before) args[n++] = i32(a);
    args[n++] = i32(static_cast<int32_t>(in_));
    args[n++] = i32(static_cast<int32_t>(bytes.size()));
    wasmtime_val_t r;
    wasm_trap_t* trap = nullptr;
    wasmtime_error_t* error = wasmtime_func_call(context_, &f, args.data(), n, &r, 1, &trap);
    if (error || trap) throw std::runtime_error("toolkit plugin " + name_ + " stopped: " + message_of(error, trap));
    return r.of.i32;
  }

  // The last call's result: from the module's slot when it has one (no call), else by asking it (two calls).
  std::string result() {
    if (slot_) {
      const std::string at = read(*slot_, 8);
      uint32_t where[2];
      std::memcpy(where, at.data(), sizeof where);  // nan-ok: two u32s, little-endian as WebAssembly's memory is
      return read(where[0], where[1]);
    }
    const auto ptr = static_cast<uint32_t>(scalar(result_, {}));
    const auto size = static_cast<uint32_t>(scalar(result_size_, {}));
    return read(ptr, size);
  }

  // A status < 0 as the toolkit's error, thrown; else the status.
  int32_t status(int32_t code) {
    if (code >= 0) return code;
    const auto ptr = static_cast<uint32_t>(scalar(error_, {}));
    const uint8_t* m = memory();
    const size_t n = memory_size();
    size_t end = ptr;
    while (end < n && m[end]) ++end;
    // nan-ok: text
    const std::string message(reinterpret_cast<const char*>(m) + std::min<size_t>(ptr, n),
                              end - std::min<size_t>(ptr, n));
    if (code == PB_PLUGIN_E_UNSUPPORTED) throw wire::Unsupported(message);
    throw std::runtime_error(message);
  }

  // The imports: a block's calls back, to the Context of the call in flight. Nothing may throw through Wasmtime's
  // frames: what the module gave that doesn't read (a text outside its memory, a value cut short), or a callback that
  // throws, becomes a trap in the module, which the call in flight reports as its error.
  static Plugin& self(void* env) { return *static_cast<Plugin*>(env); }
  template <typename F>
  static wasm_trap_t* guarded(F&& f) noexcept {
    try {
      f();
      return nullptr;
    } catch (const std::exception& e) {
      const std::string what = e.what();
      return wasmtime_trap_new(what.data(), what.size());
    } catch (...) {
      return wasmtime_trap_new("a host call failed", 18);
    }
  }
  std::string text(const wasmtime_val_t* args, int at) {
    return read(static_cast<uint32_t>(args[at].of.i32), static_cast<uint32_t>(args[at + 1].of.i32));
  }

  static wasm_trap_t* on_log(void* env, wasmtime_caller_t*, const wasmtime_val_t* args, size_t, wasmtime_val_t*,
                             size_t) {
    return guarded([&] {
      Plugin& p = self(env);
      if (p.current_) p.current_->log(p.text(args, 2), p.text(args, 0));
    });
  }
  static wasm_trap_t* on_progress(void* env, wasmtime_caller_t*, const wasmtime_val_t* args, size_t, wasmtime_val_t*,
                                  size_t) {
    return guarded([&] {
      Plugin& p = self(env);
      if (p.current_) p.current_->progress(args[0].of.f64);
    });
  }
  static wasm_trap_t* on_metric(void* env, wasmtime_caller_t*, const wasmtime_val_t* args, size_t, wasmtime_val_t*,
                                size_t) {
    return guarded([&] {
      Plugin& p = self(env);
      if (!p.current_) return;
      const std::string series = p.text(args, 0), unit = p.text(args, 5);
      if (args[2].of.i32) p.current_->metric(series, args[3].of.f64, args[4].of.f64, unit);
      else p.current_->metric(series, args[4].of.f64, unit);
    });
  }
  static wasm_trap_t* on_monitor_state(void* env, wasmtime_caller_t*, const wasmtime_val_t* args, size_t,
                                       wasmtime_val_t*, size_t) {
    return guarded([&] {
      Plugin& p = self(env);
      const int32_t s = args[0].of.i32;
      if (p.current_ && s >= 0 && s <= 2)
        p.current_->monitor_state(static_cast<MonitorState>(s), args[1].of.f64, p.text(args, 2));
    });
  }
  static wasm_trap_t* on_set_variable(void* env, wasmtime_caller_t*, const wasmtime_val_t* args, size_t,
                                      wasmtime_val_t* results, size_t) {
    return guarded([&] {
      Plugin& p = self(env);
      bool set = false;
      if (p.current_) {
        const std::string value = p.text(args, 2);
        wire::Reader r(value);
        set = p.current_->set_variable(p.text(args, 0), r.value());
      }
      results[0] = i32(set ? 1 : 0);
    });
  }

  std::string name_;
  std::unique_ptr<wasmtime_store_t, decltype(&wasmtime_store_delete)> store_{nullptr, wasmtime_store_delete};
  wasmtime_context_t* context_ = nullptr;
  std::unique_ptr<wasmtime_module_t, decltype(&wasmtime_module_delete)> module_{nullptr, wasmtime_module_delete};
  std::unique_ptr<wasmtime_linker_t, decltype(&wasmtime_linker_delete)> linker_{nullptr, wasmtime_linker_delete};
  wasmtime_instance_t instance_{};
  wasmtime_memory_t memory_{};
  wasmtime_func_t abi_{}, alloc_{}, free_{}, error_{}, result_{}, result_size_{}, catalog_{}, check_{}, make_{},
      call_{}, drop_{};
  uint32_t in_ = 0;
  size_t in_capacity_ = 0;
  std::optional<uint32_t> slot_;  // pb_plugin_result_slot's address, when the module has it
  const Context* current_ = nullptr;
  std::mutex mutex_;
};

// --- the instances ----------------------------------------------------------------------------

struct Instance {
  Instance(std::shared_ptr<Plugin> p, int32_t h) : plugin(std::move(p)), handle(h) {}
  ~Instance() { plugin->drop(handle); }
  Instance(const Instance&) = delete;
  Instance& operator=(const Instance&) = delete;
  std::string call(int32_t op, const wire::Writer& in = {}, const Context* ctx = nullptr) const {
    return plugin->call(handle, op, in, ctx);
  }
  std::shared_ptr<Plugin> plugin;
  int32_t handle;
};

wire::Writer with(const Context& ctx) {
  wire::Writer w;
  w.context(ctx);
  return w;
}

bool flag(const std::string& r) { return wire::Reader(r).u8() != 0; }

std::optional<LinearModel> linear_of(const std::string& r) {
  wire::Reader in(r);
  if (!in.u8()) return std::nullopt;
  LinearModel m;
  m.inputs = in.texts();
  m.outputs = in.texts();
  m.states = in.u32();
  m.A = in.f64s();
  m.B = in.f64s();
  m.C = in.f64s();
  m.D = in.f64s();
  m.discrete = in.u8() != 0;
  m.sample_time = in.f64();
  return m;
}

// The calls a Block and a NumericBlock share, beside their own.
#define PB_WASM_BLOCK_COMMON                                                                      \
  bool set_param(std::string_view id, double value) override {                                    \
    wire::Writer w;                                                                               \
    w.text(id);                                                                                   \
    w.f64(value);                                                                                 \
    return flag(i.call(PB_OP_SET_PARAM, w));                                                      \
  }                                                                                               \
  bool stateless() const override { return flag(i.call(PB_OP_STATELESS)); }                       \
  bool feedthrough() const override { return flag(i.call(PB_OP_FEEDTHROUGH)); }                   \
  std::optional<LinearModel> linearize(const Values& in) const override {                         \
    wire::Writer w;                                                                               \
    w.values(in);                                                                                 \
    return linear_of(i.call(PB_OP_LINEARIZE, w));                                                 \
  }                                                                                               \
  std::size_t states() const override { return wire::Reader(i.call(PB_OP_STATES)).u32(); }        \
  void integrated() override { i.call(PB_OP_INTEGRATED); }                                        \
  std::vector<double> state() const override { return wire::Reader(i.call(PB_OP_STATE)).f64s(); } \
  void set_state(const std::vector<double>& x) override {                                         \
    wire::Writer w;                                                                               \
    w.f64s(x);                                                                                    \
    i.call(PB_OP_SET_STATE, w);                                                                   \
  }                                                                                               \
  double next_breakpoint(double t) const override {                                               \
    wire::Writer w;                                                                               \
    w.f64(t);                                                                                     \
    return wire::Reader(i.call(PB_OP_NEXT_BREAKPOINT, w)).f64();                                  \
  }

class WasmBlock final : public Block {
 public:
  WasmBlock(std::shared_ptr<Plugin> p, int32_t h) : i(std::move(p), h) {}
  Values step(const Context& ctx, const Values& in) override {
    wire::Writer w = with(ctx);
    w.values(in);
    return wire::Reader(i.call(PB_OP_STEP, w, &ctx)).values();
  }
  Values outputs() const override { return wire::Reader(i.call(PB_OP_OUTPUTS)).values(); }
  std::optional<Values> outputs_for(const Context& ctx, const Values& in) const override {
    wire::Writer w = with(ctx);
    w.values(in);
    const std::string r = i.call(PB_OP_OUTPUTS_FOR, w, &ctx);
    wire::Reader read(r);
    if (!read.u8()) return std::nullopt;
    return read.values();
  }
  std::vector<double> derivatives(const Context& ctx, const Values& in) const override {
    wire::Writer w = with(ctx);
    w.values(in);
    return wire::Reader(i.call(PB_OP_DERIVATIVES, w, &ctx)).f64s();
  }
  std::vector<double> zero_crossings(const Context& ctx, const Values& in) const override {
    wire::Writer w = with(ctx);
    w.values(in);
    return wire::Reader(i.call(PB_OP_ZERO_CROSSINGS, w, &ctx)).f64s();
  }
  PB_WASM_BLOCK_COMMON

 private:
  Instance i;
};

// Its ports by position, as the host named them: they go to the module before the first span call after a change.
class WasmNumericBlock final : public NumericBlock {
 public:
  WasmNumericBlock(std::shared_ptr<Plugin> p, int32_t h) : i(std::move(p), h) {}
  void step_into(const Context& ctx, Ports ports) override { spans(PB_OP_STEP_INTO, ctx, ports); }
  bool outputs_for_into(const Context& ctx, Ports ports) const override {
    return spans(PB_OP_OUTPUTS_FOR_INTO, ctx, ports);
  }
  void outputs_into(std::span<double> out) const override {
    named();
    wire::Writer w;
    w.u32(static_cast<uint32_t>(out.size()));
    copy(wire::Reader(i.call(PB_OP_OUTPUTS_INTO, w)).f64s(), out);
  }
  void derivatives_into(const Context& ctx, std::span<const double> in, std::span<double> dx) const override {
    into(PB_OP_DERIVATIVES_INTO, ctx, in, dx);
  }
  std::size_t zero_crossing_count() const override { return wire::Reader(i.call(PB_OP_ZERO_CROSSING_COUNT)).u32(); }
  void zero_crossings_into(const Context& ctx, std::span<const double> in, std::span<double> g) const override {
    into(PB_OP_ZERO_CROSSINGS_INTO, ctx, in, g);
  }
  PB_WASM_BLOCK_COMMON

 private:
  static void copy(const std::vector<double>& from, std::span<double> to) {
    if (from.size() != to.size())
      // nan-ok: sizes
      throw std::runtime_error("toolkit plugin: " + std::to_string(from.size()) + " values for " +
                               // nan-ok: sizes
                               std::to_string(to.size()));
    std::ranges::copy(from, to.begin());
  }
  void named() const {
    if (sent_ == ports_version()) return;
    wire::Writer w;
    w.texts(input_ids());
    w.texts(output_ids());
    i.call(PB_OP_SET_PORTS, w);
    sent_ = ports_version();
  }
  bool spans(int32_t op, const Context& ctx, Ports ports) const {
    named();
    wire::Writer w = with(ctx);
    w.u64(ports.wired_mask);
    w.f64s(ports.in);
    w.u32(static_cast<uint32_t>(ports.out.size()));
    const std::string r = i.call(op, w, &ctx);
    wire::Reader read(r);
    const bool has = op == PB_OP_OUTPUTS_FOR_INTO ? read.u8() != 0 : true;
    copy(read.f64s(), ports.out);
    return has;
  }
  void into(int32_t op, const Context& ctx, std::span<const double> in, std::span<double> out) const {
    named();
    wire::Writer w = with(ctx);
    w.f64s(in);
    w.u32(static_cast<uint32_t>(out.size()));
    copy(wire::Reader(i.call(op, w, &ctx)).f64s(), out);
  }
  Instance i;
  mutable uint64_t sent_ = ~uint64_t{0};
};
#undef PB_WASM_BLOCK_COMMON

class WasmStep final : public Step {
 public:
  WasmStep(std::shared_ptr<Plugin> p, int32_t h) : i(std::move(p), h) {}
  Values outputs() const override { return wire::Reader(i.call(PB_OP_STEP_OUTPUTS)).values(); }
  void enter(const Context& ctx, const Values& in) override {
    wire::Writer w = with(ctx);
    w.values(in);
    i.call(PB_OP_ENTER, w, &ctx);
  }
  std::string tick(const Context& ctx, const Values& in) override {
    wire::Writer w = with(ctx);
    w.values(in);
    return wire::Reader(i.call(PB_OP_TICK, w, &ctx)).text();
  }
  bool may_start() const override { return flags() & 1; }
  bool ends_run() const override { return flags() & 2; }
  bool restarts() const override { return flags() & 4; }
  bool shared() const override { return flags() & 8; }

 private:
  uint8_t flags() const { return wire::Reader(i.call(PB_OP_STEP_FLAGS)).u8(); }
  Instance i;
};

// A loaded plugin's stores: the one it was loaded with, and one per folder a page has open (OpenedFolder).
class Stores {
 public:
  Stores(fs::path wasm, std::shared_ptr<Plugin> loaded) : wasm_(std::move(wasm)), loaded_(std::move(loaded)) {}

  // Where template `name` makes a block now, with its file params (`files`, by id, in `config`) taken against the
  // opened folder: absolute, and inside it, or refused.
  std::shared_ptr<Plugin> for_make(const std::string& name, const std::vector<std::string>& files, Config& config) {
    const fs::path* opened = OpenedFolder::current();
    if (!opened) return loaded_;
    const fs::path folder = opened->empty() ? fs::path() : opened->lexically_normal();
    for (const auto& id : files) {
      const auto it = config.find(id);
      if (it == config.end() || it->second.empty()) continue;
      const std::string given = it->second;
      if (folder.empty())
        throw std::runtime_error(name + " can't read " + given +
                                 ": no folder is open, and in the scratchpad a toolkit's WebAssembly plugin reads only "
                                 "the folder you opened; open the folder that holds it");
      const fs::path file = (fs::path(given).is_relative() ? folder / given : fs::path(given)).lexically_normal();
      const fs::path inside = file.lexically_relative(folder);
      if (inside.empty() || *inside.begin() == "..")
        throw std::runtime_error(name + " can't read " + given + ": it is outside the folder you opened, " +
                                 folder.string() +
                                 ", and in the scratchpad a toolkit's WebAssembly plugin reads only "
                                 "that folder");
      it->second = file.string();
    }
    return in(folder);
  }

 private:
  // The folder's store: the one made for it, while a block of it lives; else a new one, which reads only it.
  std::shared_ptr<Plugin> in(const fs::path& folder) {
    std::lock_guard lock(mutex_);
    if (current_ && current_folder_ == folder) return current_;
    std::shared_ptr<Plugin> p = by_folder_[folder].lock();
    if (!p) {
      WasmFiles files;
      if (!folder.empty()) files.read.push_back(folder);
      p = std::make_shared<Plugin>(wasm_, files);
      by_folder_[folder] = p;
    }
    std::erase_if(by_folder_, [](const auto& kv) { return kv.second.expired(); });
    current_ = p, current_folder_ = folder;  // kept for the next block, until another folder is opened
    return p;
  }

  fs::path wasm_;
  std::shared_ptr<Plugin> loaded_;
  std::mutex mutex_;
  std::map<fs::path, std::weak_ptr<Plugin>> by_folder_;
  std::shared_ptr<Plugin> current_;
  fs::path current_folder_;
};

std::vector<std::shared_ptr<Plugin>>& loaded() {
  static std::vector<std::shared_ptr<Plugin>> all;  // for the life of the process, as dlopen's handles
  return all;
}

}  // namespace

bool wasm_plugins_available() { return true; }

std::string wasmtime_version() { return WASMTIME_VERSION; }

std::vector<std::string> load_wasm_plugin(Registry& registry, const fs::path& wasm, const WasmFiles& files) {
  auto plugin = std::make_shared<Plugin>(wasm, files);
  const json catalog = plugin->catalog();
  const auto stores = std::make_shared<Stores>(wasm, plugin);
  // the whole catalog read first: one that doesn't read adds nothing, so a native plugin can stand in for it
  std::vector<std::pair<Template, const json*>> read;
  for (const auto& j : catalog.at("templates")) {
    (void)j.at("makes").get<std::string>(), (void)j.at("checks").get<bool>();
    read.emplace_back(wire::template_from_json(j), &j);
  }
  std::vector<std::string> added;
  for (auto& [t, at] : read) {
    const json& j = *at;
    if (registry.find(t.name)) continue;
    const std::string name = t.name, makes = j.at("makes").get<std::string>();
    std::vector<std::string> file_params;  // read in the opened folder (OpenedFolder)
    for (const auto& p : t.def.params)
      if (p.type == "file") file_params.push_back(p.id);
    if (makes == "block") {
      t.make = [stores, name, file_params](const Values& params, const Config& given) -> std::unique_ptr<Block> {
        Config config = given;
        const auto in = stores->for_make(name, file_params, config);
        const auto [handle, kind] = in->make(name, params, config);
        if (kind == PB_PLUGIN_NUMERIC) return std::make_unique<WasmNumericBlock>(in, handle);
        return std::make_unique<WasmBlock>(in, handle);
      };
    } else if (makes == "step") {
      t.make_step = [stores, name, file_params](const Values& params, const Config& given) -> std::unique_ptr<Step> {
        Config config = given;
        const auto in = stores->for_make(name, file_params, config);
        return std::make_unique<WasmStep>(in, in->make(name, params, config).first);
      };
    }
    if (j.at("checks").get<bool>())
      t.check = [plugin, name](const BlockDef& def, const Config& config) { plugin->check_def(name, def, config); };
    registry.add(std::move(t));
    added.push_back(name);
  }
  loaded().push_back(std::move(plugin));
  return added;
}

std::vector<std::string> check_wasm_plugin(const fs::path& wasm) {
  const json catalog = Plugin(wasm, {}).catalog();
  std::vector<std::string> names;
  for (const auto& j : catalog.at("templates")) names.push_back(wire::template_from_json(j).name);
  return names;
}

}  // namespace paperboat::toolkit

#else  // no Wasmtime in this build

namespace paperboat::toolkit {

bool wasm_plugins_available() { return false; }

std::string wasmtime_version() { return {}; }

std::vector<std::string> load_wasm_plugin(Registry&, const std::filesystem::path&, const WasmFiles&) {
  throw std::runtime_error("this Simplicial was built without WebAssembly plugins (PAPERBOAT_WASMTIME)");
}

std::vector<std::string> check_wasm_plugin(const std::filesystem::path&) {
  throw std::runtime_error("this Simplicial was built without WebAssembly plugins (PAPERBOAT_WASMTIME)");
}

}  // namespace paperboat::toolkit

#endif
