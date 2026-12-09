// A toolkit plugin module's side of the plugin ABI (paperboat/plugin.h, simplicial#412): the exports, over a registry
// the toolkit's own register function fills (PAPERBOAT_TOOLKIT_PLUGIN's paperboat_plugin_register, the same plugin.cpp
// a native plugin is built from). Linked into <name>.plugin.wasm by paperboat_add_toolkit_plugin; natively into tests.

#include <cstdlib>
#include <exception>
#include <map>
#include <memory>
#include <stop_token>
#include <string>
#include <string_view>
#include <utility>

#include "paperboat/plugin.h"
#include "paperboat/toolkit/plugin_wire.hpp"
#include "paperboat/toolkit/registry.hpp"

namespace tk = paperboat::toolkit;
namespace wire = paperboat::toolkit::plugin_wire;

// The toolkit's register function: PAPERBOAT_TOOLKIT_PLUGIN defines it.
extern "C" void paperboat_plugin_register(tk::Registry& registry);

#if defined(__wasm__) && !defined(PB_PLUGIN_TEST_HOST)
extern "C" {
__attribute__((import_module("paperboat_plugin"), import_name("log"))) void pb_host_log(const char* level,
                                                                                        size_t level_size,
                                                                                        const char* text,
                                                                                        size_t text_size);
__attribute__((import_module("paperboat_plugin"), import_name("progress"))) void pb_host_progress(double fraction);
__attribute__((import_module("paperboat_plugin"), import_name("metric"))) void pb_host_metric(
    const char* series, size_t series_size, int32_t has_x, double x, double y, const char* unit, size_t unit_size);
__attribute__((import_module("paperboat_plugin"), import_name("monitor_state"))) void pb_host_monitor_state(
    int32_t state, double value, const char* port, size_t port_size);
__attribute__((import_module("paperboat_plugin"), import_name("set_variable"))) int32_t
pb_host_set_variable(const char* name, size_t name_size, const uint8_t* value, size_t value_size);
}
#else
namespace {
pb_plugin_host g_host{};
void pb_host_log(const char* level, size_t level_size, const char* text, size_t text_size) {
  if (g_host.log) g_host.log(g_host.user, level, level_size, text, text_size);
}
void pb_host_progress(double fraction) {
  if (g_host.progress) g_host.progress(g_host.user, fraction);
}
void pb_host_metric(const char* series, size_t series_size, int32_t has_x, double x, double y, const char* unit,
                    size_t unit_size) {
  if (g_host.metric) g_host.metric(g_host.user, series, series_size, has_x, x, y, unit, unit_size);
}
void pb_host_monitor_state(int32_t state, double value, const char* port, size_t port_size) {
  if (g_host.monitor_state) g_host.monitor_state(g_host.user, state, value, port, port_size);
}
int32_t pb_host_set_variable(const char* name, size_t name_size, const uint8_t* value, size_t value_size) {
  return g_host.set_variable ? g_host.set_variable(g_host.user, name, name_size, value, value_size) : 0;
}
}  // namespace
extern "C" void pb_plugin_set_host(const pb_plugin_host* host) { g_host = host ? *host : pb_plugin_host{}; }
#endif

namespace {

std::string g_error;
std::string g_result;

const tk::Registry& registry() {
  static const tk::Registry r = [] {
    tk::Registry made;
    paperboat_plugin_register(made);
    return made;
  }();
  return r;
}

struct Instance {
  std::unique_ptr<tk::Block> block;
  tk::NumericBlock* numeric = nullptr;
  std::unique_ptr<tk::Step> step;
};
std::map<int32_t, Instance>& instances() {
  static std::map<int32_t, Instance> all;
  return all;
}
int32_t g_next = 1;

// A Context rebuilt from the wire, with the host's imports as its callbacks.
struct Ctx {
  explicit Ctx(wire::Reader& in) : data(in.context()) {
    if (data.stop) {
      stop = std::stop_source();
      stop.request_stop();
    }
    ctx.t = data.t;
    ctx.dt = data.dt;
    ctx.node = data.node;
    ctx.minor = data.minor;
    ctx.keys_down = &data.keys;
    ctx.stop = stop.get_token();
    ctx.log_fn = &log;
    ctx.progress_fn = &progress;
    ctx.metric_fn = &metric;
    ctx.monitor_state_fn = &monitor;
    ctx.set_variable_fn = &set_variable;
  }
  Ctx(const Ctx&) = delete;
  Ctx& operator=(const Ctx&) = delete;

  wire::ContextData data;
  std::stop_source stop{std::nostopstate};  // made only for a stop already asked for: no allocation per call
  tk::Context ctx;
  tk::LogFn log = [](std::string_view, std::string_view level, std::string_view text) {
    pb_host_log(level.data(), level.size(), text.data(), text.size());
  };
  tk::ProgressFn progress = [](std::string_view, double fraction) { pb_host_progress(fraction); };
  tk::MetricFn metric = [](std::string_view, std::string_view series, std::optional<double> x, double y,
                           std::string_view unit) {
    pb_host_metric(series.data(), series.size(), x ? 1 : 0, x.value_or(0.0), y, unit.data(), unit.size());
  };
  tk::MonitorStateFn monitor = [](std::string_view, tk::MonitorState state, double value, std::string_view port) {
    pb_host_monitor_state(static_cast<int32_t>(state), value, port.data(), port.size());
  };
  tk::SetVariableFn set_variable = [](std::string_view name, const tk::Value& value) {
    wire::Writer w;
    w.value(value);
    const std::string& bytes = w.bytes();
    // nan-ok: the wire's bytes, passed on
    return pb_host_set_variable(name.data(), name.size(), reinterpret_cast<const uint8_t*>(bytes.data()),
                                bytes.size()) != 0;
  };
};

struct Status {
  int32_t code;
  std::string message;
};

// Where the last call's result is, for pb_plugin_result_slot: kept current after every call.
struct ResultSlot {
  const uint8_t* data;
  size_t size;
} g_slot{};

// Runs `f`, keeping its error: a throw from the toolkit is PB_PLUGIN_E_FAILED, never out of the ABI.
template <class F>
int32_t run_guarded(F&& f) {
  g_error.clear();
  try {
    return f();
  } catch (const Status& s) {
    g_error = s.message;
    return s.code;
  } catch (const wire::Unsupported& e) {
    g_error = e.what();
    return PB_PLUGIN_E_UNSUPPORTED;
  } catch (const std::exception& e) {
    g_error = e.what();
    return PB_PLUGIN_E_FAILED;
  } catch (...) {
    g_error = "the toolkit threw something that is not a std::exception";
    return PB_PLUGIN_E_FAILED;
  }
}

template <class F>
int32_t guarded(F&& f) {
  const int32_t code = run_guarded(std::forward<F>(f));
  const auto* at = reinterpret_cast<const uint8_t*>(g_result.data());  // nan-ok: where the bytes are, not their values
  g_slot = {at, g_result.size()};
  return code;
}

wire::Reader reader(const uint8_t* in, size_t size) {
  if (!in && size) throw Status{PB_PLUGIN_E_ARGUMENT, "a null input"};
  return wire::Reader(in, size);
}

const tk::Template& find(const std::string& name) {
  const tk::Template* t = registry().find(name);
  if (!t) throw Status{PB_PLUGIN_E_ARGUMENT, "no template \"" + name + "\" in this plugin"};
  return *t;
}

void read_error(const std::invalid_argument& e) { throw Status{PB_PLUGIN_E_ARGUMENT, e.what()}; }

// What the Values ops and the span ops of a block answer.
void block_op(Instance& i, int32_t op, wire::Reader& in, wire::Writer& out) {
  tk::Block& b = *i.block;
  switch (op) {
    case PB_OP_STEP: {
      Ctx c(in);
      out.values(b.step(c.ctx, in.values()));
      return;
    }
    case PB_OP_OUTPUTS: out.values(b.outputs()); return;
    case PB_OP_OUTPUTS_FOR: {
      Ctx c(in);
      const auto y = b.outputs_for(c.ctx, in.values());
      out.u8(y ? 1 : 0);
      if (y) out.values(*y);
      return;
    }
    case PB_OP_FEEDTHROUGH: out.u8(b.feedthrough() ? 1 : 0); return;
    case PB_OP_STATELESS: out.u8(b.stateless() ? 1 : 0); return;
    case PB_OP_SET_PARAM: {
      const std::string id = in.text();
      out.u8(b.set_param(id, in.f64()) ? 1 : 0);
      return;
    }
    case PB_OP_STATES: out.u32(static_cast<uint32_t>(b.states())); return;
    case PB_OP_STATE: out.f64s(b.state()); return;
    case PB_OP_SET_STATE: b.set_state(in.f64s()); return;
    case PB_OP_DERIVATIVES: {
      Ctx c(in);
      out.f64s(b.derivatives(c.ctx, in.values()));
      return;
    }
    case PB_OP_INTEGRATED: b.integrated(); return;
    case PB_OP_ZERO_CROSSINGS: {
      Ctx c(in);
      out.f64s(b.zero_crossings(c.ctx, in.values()));
      return;
    }
    case PB_OP_NEXT_BREAKPOINT: out.f64(b.next_breakpoint(in.f64())); return;
    case PB_OP_LINEARIZE: {
      const auto m = b.linearize(in.values());
      out.u8(m ? 1 : 0);
      if (!m) return;
      out.texts(m->inputs);
      out.texts(m->outputs);
      out.u32(static_cast<uint32_t>(m->states));
      out.f64s(m->A);
      out.f64s(m->B);
      out.f64s(m->C);
      out.f64s(m->D);
      out.u8(m->discrete ? 1 : 0);
      out.f64(m->sample_time);
      return;
    }
    default: break;
  }
  // nan-ok: an int
  if (!i.numeric) throw Status{PB_PLUGIN_E_UNSUPPORTED, "op " + std::to_string(op) + " is not a block's"};
  tk::NumericBlock& n = *i.numeric;
  switch (op) {
    case PB_OP_SET_PORTS: {
      auto inputs = in.texts();
      n.set_ports(std::move(inputs), in.texts());
      return;
    }
    case PB_OP_STEP_INTO:
    case PB_OP_OUTPUTS_FOR_INTO: {
      Ctx c(in);
      const uint64_t wired = in.u64();
      const std::vector<double> x = in.f64s();
      std::vector<double> y(in.u32());
      const tk::Ports ports{.in = x, .out = y, .wired_mask = wired};
      if (op == PB_OP_STEP_INTO) {
        n.step_into(c.ctx, ports);
      } else {
        const bool has = n.outputs_for_into(c.ctx, ports);
        out.u8(has ? 1 : 0);
      }
      out.f64s(y);
      return;
    }
    case PB_OP_OUTPUTS_INTO: {
      std::vector<double> y(in.u32());
      n.outputs_into(y);
      out.f64s(y);
      return;
    }
    case PB_OP_DERIVATIVES_INTO:
    case PB_OP_ZERO_CROSSINGS_INTO: {
      Ctx c(in);
      const std::vector<double> x = in.f64s();
      std::vector<double> y(in.u32());
      if (op == PB_OP_DERIVATIVES_INTO) n.derivatives_into(c.ctx, x, y);
      else n.zero_crossings_into(c.ctx, x, y);
      out.f64s(y);
      return;
    }
    case PB_OP_ZERO_CROSSING_COUNT: out.u32(static_cast<uint32_t>(n.zero_crossing_count())); return;
    default: throw Status{PB_PLUGIN_E_ARGUMENT, "no op " + std::to_string(op)};  // nan-ok: an int
  }
}

void step_op(tk::Step& s, int32_t op, wire::Reader& in, wire::Writer& out) {
  switch (op) {
    case PB_OP_ENTER: {
      Ctx c(in);
      s.enter(c.ctx, in.values());
      return;
    }
    case PB_OP_TICK: {
      Ctx c(in);
      out.text(s.tick(c.ctx, in.values()));
      return;
    }
    case PB_OP_STEP_OUTPUTS: out.values(s.outputs()); return;
    case PB_OP_STEP_FLAGS:
      out.u8(static_cast<uint8_t>((s.may_start() ? 1 : 0) | (s.ends_run() ? 2 : 0) | (s.restarts() ? 4 : 0) |
                                  (s.shared() ? 8 : 0)));
      return;
    default: throw Status{PB_PLUGIN_E_UNSUPPORTED, "op " + std::to_string(op) + " is not a step's"};  // nan-ok: an int
  }
}

}  // namespace

extern "C" {

uint32_t pb_plugin_abi(void) { return PB_PLUGIN_ABI; }
void* pb_plugin_alloc(size_t size) { return std::malloc(size ? size : 1); }
void pb_plugin_free(void* p) { std::free(p); }
const char* pb_plugin_error(void) { return g_error.c_str(); }
// nan-ok: the wire's bytes, passed on
const uint8_t* pb_plugin_result(void) { return reinterpret_cast<const uint8_t*>(g_result.data()); }
size_t pb_plugin_result_size(void) { return g_result.size(); }
const void* pb_plugin_result_slot(void) { return &g_slot; }

int32_t pb_plugin_catalog(void) {
  return guarded([] {
    const tk::Registry& r = registry();
    for (const auto& package : r.packages()) {
      if (const auto objects = r.objects(package); !objects.empty())
        throw Status{PB_PLUGIN_E_UNSUPPORTED,
                     "station object " + objects.front()->name + ": plugin ABI 1 carries blocks and steps only"};
      if (const auto analyses = r.analyses(package); !analyses.empty())
        throw Status{PB_PLUGIN_E_UNSUPPORTED,
                     "analysis " + analyses.front()->name + ": plugin ABI 1 carries blocks and steps only"};
      if (const auto connectors = r.connectors(package); !connectors.empty())
        throw Status{PB_PLUGIN_E_UNSUPPORTED, "connector " + package + "/" + connectors.front()->name +
                                                  ": plugin ABI 1 carries blocks and steps only"};
    }
    nlohmann::json templates = nlohmann::json::array();
    for (const tk::Template* t : r.all()) templates.push_back(wire::template_json(*t));
    g_result = nlohmann::json{{"abi", PB_PLUGIN_ABI}, {"templates", std::move(templates)}}.dump();
    return PB_PLUGIN_OK;
  });
}

int32_t pb_plugin_check(const uint8_t* in, size_t size) {
  return guarded([&] {
    g_result.clear();
    std::string name, def;
    tk::Config config;
    try {
      wire::Reader r = reader(in, size);
      name = r.text();
      def = r.text();
      config = r.config();
    } catch (const std::invalid_argument& e) {
      read_error(e);
    }
    const tk::Template& t = find(name);
    if (t.check) t.check(wire::def_from_json(nlohmann::json::parse(def)), config);
    return PB_PLUGIN_OK;
  });
}

int32_t pb_plugin_make(const uint8_t* in, size_t size) {
  return guarded([&] {
    g_result.clear();
    std::string name;
    tk::Values params;
    tk::Config config;
    try {
      wire::Reader r = reader(in, size);
      name = r.text();
      params = r.values();
      config = r.config();
    } catch (const std::invalid_argument& e) {
      read_error(e);
    }
    const tk::Template& t = find(name);
    Instance i;
    if (t.make) {
      i.block = t.make(params, config);
      if (!i.block) throw std::runtime_error(name + ": made no block");
      i.numeric = dynamic_cast<tk::NumericBlock*>(i.block.get());
    } else if (t.make_step) {
      i.step = t.make_step(params, config);
      if (!i.step) throw std::runtime_error(name + ": made no step");
    } else {
      throw Status{PB_PLUGIN_E_ARGUMENT, name + " makes nothing (an abstract template)"};
    }
    const int32_t handle = g_next++;
    g_result.assign(1, static_cast<char>(i.step ? PB_PLUGIN_STEP : i.numeric ? PB_PLUGIN_NUMERIC : PB_PLUGIN_BLOCK));
    instances().emplace(handle, std::move(i));
    return handle;
  });
}

int32_t pb_plugin_call(int32_t handle, int32_t op, const uint8_t* in, size_t size) {
  return guarded([&] {
    g_result.clear();
    const auto it = instances().find(handle);
    // nan-ok: an int
    if (it == instances().end()) throw Status{PB_PLUGIN_E_NOT_FOUND, "no instance " + std::to_string(handle)};
    wire::Reader r = reader(in, size);
    wire::Writer w;
    try {
      if (it->second.step) step_op(*it->second.step, op, r, w);
      else block_op(it->second, op, r, w);
    } catch (const wire::Unsupported&) {
      throw;
    } catch (const std::invalid_argument& e) {
      // the toolkit's own invalid_argument is its failure; only a short read is the host's
      if (std::string_view(e.what()).starts_with("plugin wire:")) read_error(e);
      throw;
    }
    g_result = w.take();
    return PB_PLUGIN_OK;
  });
}

int32_t pb_plugin_drop(int32_t handle) {
  return guarded([&] {
    // nan-ok: an int
    if (instances().erase(handle) == 0) throw Status{PB_PLUGIN_E_NOT_FOUND, "no instance " + std::to_string(handle)};
    return PB_PLUGIN_OK;
  });
}

}  // extern "C"
