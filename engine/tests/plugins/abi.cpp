// A toolkit for the plugin ABI's tests (plugin_module_test.cpp, simplicial#412): one of each thing ABI 1 carries, as
// its plugin.cpp would register it. Natively a plugin like any other; as WebAssembly, abitest.plugin.wasm.
// Its types (amplify, tank, take, image, parent) are no built-in block's, so a flow runs this toolkit's own.
#include <cmath>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>

#include <paperboat/toolkit/plugin.hpp>
#include <paperboat/toolkit/registry.hpp>

namespace tk = paperboat::toolkit;

namespace {

// A NumericBlock: y = k u, k tunable, with a zero crossing at y = 1 and a state-free feedthrough.
struct Gain final : tk::NumericBlock {
  explicit Gain(const tk::Values& p) : k(tk::get_or(p, "k", 1.0)) {}
  void step_into(const tk::Context&, tk::Ports ports) override {
    y = k * (ports.wired(0) ? ports.in[0] : 0.0);
    ports.out[0] = y;
  }
  void outputs_into(std::span<double> out) const override { out[0] = y; }
  bool outputs_for_into(const tk::Context&, tk::Ports ports) const override {
    ports.out[0] = k * ports.in[0];
    return true;
  }
  std::size_t zero_crossing_count() const override { return 1; }
  void zero_crossings_into(const tk::Context&, std::span<const double> in, std::span<double> g) const override {
    g[0] = k * in[0] - 1;
  }
  bool set_param(std::string_view id, double value) override {
    if (id != "k") return false;
    k = value;
    return true;
  }
  double k;
  double y = 0;
};

// A Values block with a state the run integrates (y' = a u), which logs, reports progress and a metric, sets a
// variable and says its monitor state; it answers in every kind of value but a handle, and throws when told to.
struct Integrator final : tk::Block {
  static constexpr bool values_ports = true;
  explicit Integrator(const tk::Values& p, const tk::Config& c)
      : a(tk::get_or(p, "a", 1.0)), label(c.contains("label") ? c.at("label") : "") {}
  tk::Values step(const tk::Context& ctx, const tk::Values& in) override {
    if (tk::get_text(in, "say") == "throw") throw std::runtime_error("told to throw at t = " + std::to_string(ctx.t));
    ctx.log("at " + std::string(ctx.node), ctx.minor ? "debug" : "info");
    ctx.progress(ctx.t / 10);
    ctx.metric("y", ctx.t, y, "m");
    ctx.monitor_state(y > 1 ? tk::MonitorState::Trip : tk::MonitorState::Ok, y, "u");
    ctx.set_variable("last", y);
    keys = ctx.keys_down ? static_cast<double>(ctx.keys_down->size()) : -1;
    stopped = ctx.stop_requested();
    return outputs();
  }
  tk::Values outputs() const override {
    return {{"y", y},       {"v", tk::Vector{y, 2 * y}},     {"m", tk::Table{{1, 2}, {3, y}}}, {"label", label},
            {"keys", keys}, {"stopped", stopped ? 1.0 : 0.0}};
  }
  bool feedthrough() const override { return false; }
  std::size_t states() const override { return 1; }
  std::vector<double> state() const override { return {y}; }
  void set_state(const std::vector<double>& x) override { y = x.at(0); }
  std::vector<double> derivatives(const tk::Context&, const tk::Values& in) const override {
    return {a * tk::get_or(in, "u")};
  }
  std::vector<double> zero_crossings(const tk::Context&, const tk::Values&) const override { return {y - 1}; }
  double next_breakpoint(double t) const override { return std::floor(t) + 1; }
  void integrated() override { ++integrations; }
  std::optional<tk::LinearModel> linearize(const tk::Values&) const override {
    return tk::LinearModel{.inputs = {"u"}, .outputs = {"y"}, .states = 1, .A = {0}, .B = {a}, .C = {1}, .D = {0}};
  }
  double a;
  std::string label;
  double y = 0;
  double keys = 0;
  bool stopped = false;
  int integrations = 0;
};

// A Step: on entry it takes its input; it leaves by `out` on its second tick, with what it took as its output.
struct Take final : tk::Step {
  explicit Take(const tk::Values&) {}
  void enter(const tk::Context&, const tk::Values& in) override {
    took = tk::get_or(in, "x");
    ticks = 0;
  }
  std::string tick(const tk::Context&, const tk::Values&) override { return ++ticks >= 2 ? "out" : ""; }
  tk::Values outputs() const override { return {{"took", took}}; }
  bool may_start() const override { return true; }
  bool shared() const override { return true; }
  double took = 0;
  int ticks = 0;
};

// Makes a handle: what ABI 1 can't carry.
struct Image final : tk::Block {
  static constexpr bool values_ports = true;
  tk::Values step(const tk::Context&, const tk::Values&) override { return {{"image", tk::make_handle("image", 1)}}; }
};

// Reads its file param when it is made: its size in bytes. What a WebAssembly plugin's store may read (the scratchpad's
// opened folder, simplicial#412) decides whether it can.
struct Peek final : tk::Block {
  static constexpr bool values_ports = true;
  explicit Peek(const tk::Values&, const tk::Config& c) {
    const std::string path = c.contains("path") ? c.at("path") : "";
    std::ifstream in(path, std::ios::binary);
    if (!in) throw std::runtime_error("can't read " + path);
    size = static_cast<double>(std::string(std::istreambuf_iterator<char>(in), {}).size());
  }
  tk::Values step(const tk::Context&, const tk::Values&) override { return outputs(); }
  tk::Values outputs() const override { return {{"size", size}}; }
  double size = 0;
};

void add(tk::Registry& r) {
  auto gain = tk::define_block<Gain>("abitest", {.type = "amplify",
                                                 .label = "Amplify",
                                                 .kind = tk::Kind::Function,
                                                 .inputs = {{"u"}},
                                                 .outputs = {{"y"}},
                                                 .params = {{.id = "k", .default_value = 1.0, .unit = "1"}},
                                                 .description = "y = k u",
                                                 .view = {.compact = true, .glyph = "gain", .value = "{k}"}});
  r.add(std::move(gain));
  auto integrator = tk::define_block<Integrator>(
      "abitest", {.type = "tank",
                  .label = "Tank",
                  .inputs = {{"u"}, {.id = "say", .type = "text"}},
                  .outputs = {{"y"},
                              tk::vector_port("v", 2),
                              tk::matrix_port("m"),
                              {.id = "label", .type = "text"},
                              {"keys"},
                              {"stopped"}},
                  .params = {{.id = "a", .default_value = 1.0},
                             {.id = "label", .type = "text", .default_text = "hi"},
                             {.id = "mode", .type = "enum", .default_text = "fast", .options = {"fast", "slow"}}},
                  .feedthrough = false,
                  .cacheable = false,
                  .flows = {"signal"},
                  .sample_time = "0.1"});
  integrator.extendable = true;
  integrator.config = {{"label", "hi"}};
  integrator.check = [](const tk::BlockDef& def, const tk::Config&) {
    if (def.params.empty()) throw std::invalid_argument(def.type + " needs a param");
  };
  r.add(std::move(integrator));
  r.add(tk::define_block<Take>(
      "abitest",
      {.type = "take", .label = "Take", .inputs = {{"in", "step"}, {"x"}}, .outputs = {{"out", "step"}, {"took"}}}));
  r.add(tk::define_block<Image>(
      "abitest", {.type = "image", .label = "Image", .kind = tk::Kind::Source, .outputs = {{"image", "image"}}}));
  r.add(tk::define_block<Peek>("abitest", {.type = "peek",
                                           .label = "Peek",
                                           .kind = tk::Kind::Source,
                                           .outputs = {{"size"}},
                                           .params = {{.id = "path", .type = "file"}}}));
  tk::Template parent;
  parent.name = "abitest/parent";
  parent.def = {.type = "parent",
                .label = "Parent",
                .forms = {{.name = "a", .inputs = {{"u"}}}, {.name = "b", .outputs = {{"y"}}}}};
  parent.abstract = true;
  r.add(std::move(parent));
}

}  // namespace

PAPERBOAT_TOOLKIT_PLUGIN(add)
