// NumericModel (#258, E1): a Model on arrays of doubles, run by the engine with no map per call, and Model's Values
// forms as its adapters by its linked block's ports. A Model in both forms gives the same bits.
#include <map>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>

#include "paperboat/core/run.hpp"
#include "rig.hpp"

namespace core = paperboat::core;
namespace tk = paperboat::toolkit;
using core::json;

namespace {

// A ball pushed by u, bouncing on the floor and counting its bounces in d (as rig::CountingBall): x = [h, v],
// h'' = u − 9.81 until `stop` bounces, then u. Its outputs: h, v, bounces and h + u (feedthrough).
struct PushedValues final : tk::Model {
  explicit PushedValues(const tk::Values& p)
      : Model({tk::get_or(p, "h0", 1), 0.0}, tk::get_text(p, "solver", "auto")),
        e(tk::get_or(p, "e", 0.8)),
        stop(tk::get_or(p, "stop", 1e9)) {
    discrete() = {0.0};
  }
  tk::solve::State derivatives(double, const tk::solve::State& s, const tk::Values& in) const override {
    return {s[1], tk::get_or(in, "u") + (d()[0] >= stop ? 0.0 : -9.81)};
  }
  tk::Values outputs(double, const tk::solve::State& s, const tk::Values& in) const override {
    return {{"h", s[0]}, {"v", s[1]}, {"bounces", d()[0]}, {"hu", s[0] + tk::get_or(in, "u")}};
  }
  bool feedthrough() const override { return true; }
  tk::solve::State events(double, const tk::solve::State& s, const tk::Values& in) const override {
    return {s[0], tk::get_or(in, "u") - 5};
  }
  void on_event(std::size_t which, double, tk::solve::State& s, const tk::Values& in) override {
    if (which == 1) {
      s[1] += tk::get_or(in, "u");
      return;
    }
    if (s[1] >= 0) return;
    s = {0.0, -e * s[1]};
    discrete()[0] += 1;
  }
  tk::Values read() const override {
    return {{"h", x()[0]}, {"v", x()[1]}, {"bounces", d()[0]}, {"hu", x()[0] + held}};
  }
  void step(const tk::Context& ctx, const tk::Values& in) override {
    held = tk::get_or(in, "u");
    Model::step(ctx, in);
  }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  double e, stop, held = 0;
};

// The same ball on numbers: u[0] is its input u; y is h, v, bounces, hu in its outputs' order.
struct PushedNumbers final : tk::NumericModel {
  explicit PushedNumbers(const tk::Values& p)
      : NumericModel({tk::get_or(p, "h0", 1), 0.0}, tk::get_text(p, "solver", "auto")),
        e(tk::get_or(p, "e", 0.8)),
        stop(tk::get_or(p, "stop", 1e9)) {
    discrete() = {0.0};
  }
  void derivatives_into(double, std::span<const double> s, std::span<const double> u,
                        std::span<double> dx) const override {
    dx[0] = s[1];
    dx[1] = u[0] + (d()[0] >= stop ? 0.0 : -9.81);
  }
  void outputs_into(double, std::span<const double> s, std::span<const double> u, std::span<double> y) const override {
    y[0] = s[0];
    y[1] = s[1];
    y[2] = d()[0];
    y[3] = s[0] + u[0];
  }
  bool feedthrough() const override { return true; }
  std::size_t event_count() const override { return 2; }
  void events_into(double, std::span<const double> s, std::span<const double> u, std::span<double> g) const override {
    g[0] = s[0];
    g[1] = u[0] - 5;
  }
  void take_event(std::size_t which, double, std::span<double> s, std::span<const double> u) override {
    if (which == 1) {
      s[1] += u[0];
      return;
    }
    if (s[1] >= 0) return;
    s[1] = -e * s[1];
    s[0] = 0.0;
    discrete()[0] += 1;
  }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  double e, stop;
};

// Values of numbers as a map that compares (Values' don't: a Handle has no ==).
std::map<std::string, double> as_map(const tk::Values& values) {
  std::map<std::string, double> out;
  for (const auto& [id, v] : values) out[id] = std::get<double>(v);
  return out;
}

tk::ObjectDef pushed(const std::string& type) {
  return {.type = type,
          .label = "Pushed ball",
          .props = {{.id = "h0", .default_value = 1},
                    {.id = "e", .default_value = 0.8},
                    {.id = "stop", .default_value = 1e9},
                    {.id = "solver", .type = "text", .default_text = "auto"}},
          .block = tk::BlockDef{.type = type,
                                .label = "Pushed ball",
                                .kind = tk::Kind::Source,
                                .inputs = {{"u"}},
                                .outputs = {{"h"}, {"v"}, {"bounces"}, {"hu"}}}};
}

const tk::Catalog& catalog() {
  static const tk::Registry registry = [] {
    tk::Registry r = rig::registry();
    r.add(tk::define_object<PushedValues>("rig", pushed("pushed-values")));
    r.add(tk::define_object<PushedNumbers>("rig", pushed("pushed-numbers")));
    return r;
  }();
  static const tk::Catalog c =
      tk::load_descriptor("domain = \"rig\"\nimport = [\"base\", \"math\", \"signal\", \"board\"]\n", registry);
  return c;
}

// Every signal message of a run of the ball of `type`, pushed by a sine of amplitude 6 (its events at u = 5),
// on `settings`.
std::vector<json> signals(const std::string& type, const json& props, const json& settings) {
  std::vector<json> out;
  const core::Station spec{.engine = "test", .catalog = &catalog(), .run = {.duration = 3, .real_time = false}};
  const json station = {{"objects", {{{"id", "ball"}, {"type", type}, {"props", props}}}}};
  const json graph = {{"nodes",
                       {{{"id", "ball"}, {"type", type}},
                        {{"id", "push"}, {"type", "sine"}, {"params", {{"amplitude", 6}, {"frequency", 1}}}},
                        {{"id", "gh"}, {"type", "graph"}},
                        {{"id", "gn"}, {"type", "graph"}},
                        {{"id", "gu"}, {"type", "graph"}}}},
                      {"edges",
                       {{{"from", {"push", "y"}}, {"to", {"ball", "u"}}},
                        {{"from", {"ball", "h"}}, {"to", {"gh", "in"}}},
                        {{"from", {"ball", "bounces"}}, {"to", {"gn", "in"}}},
                        {{"from", {"ball", "hu"}}, {"to", {"gu", "in"}}}}}};
  REQUIRE(core::run(
              "r", graph, station, spec,
              [&](const json& m) {
                if (m["type"] == "signal") out.push_back(m);
              },
              nullptr, {}, settings) == "done");
  return out;
}

}  // namespace

TEST_CASE("a NumericModel runs as the same Model on Values, bit for bit (#258)") {
  const json props = {{"h0", 1}, {"e", 0.8}, {"stop", 4}};
  for (const json& settings :
       {json{{"solver", "rk4"}},
        json{{"solver", "rk45"}, {"solver_options", {{"rtol", 1e-9}, {"atol", 1e-12}, {"max_step", 0.02}}}}}) {
    const auto values = signals("pushed-values", props, settings);
    const auto numbers = signals("pushed-numbers", props, settings);
    REQUIRE(values.size() > 100);
    CHECK(numbers == values);
  }
  // on a solver of its own it steps itself: step() and read(), its adapters, under the inputs it held
  json own = props;
  own["solver"] = "rk4";
  const auto values = signals("pushed-values", own, {{"solver", "rk4"}});
  REQUIRE(values.size() > 100);
  CHECK(signals("pushed-numbers", own, {{"solver", "rk4"}}) == values);
}

TEST_CASE("a NumericModel's Values forms are adapters by its linked block's ports (#258)") {
  const tk::Values props = {{"h0", 2.0}, {"e", 0.5}, {"stop", 1.0}};
  const PushedValues values(props);
  PushedNumbers numbers(props);
  numbers.set_ports({"u"}, {"h", "v", "bounces", "hu"});
  const tk::solve::State x = {0.25, -3.0};
  const tk::Values in = {{"u", 1.5}};
  CHECK(numbers.derivatives(0, x, in) == values.derivatives(0, x, in));
  CHECK(numbers.derivatives(0, x, {}) == values.derivatives(0, x, {}));  // unwired: u reads 0
  CHECK(as_map(numbers.outputs(0, x, in)) == as_map(values.outputs(0, x, in)));
  CHECK(numbers.events(0, x, in) == values.events(0, x, in));
  auto a = x, b = x;
  PushedValues moved(props);
  moved.on_event(0, 0, a, in);
  numbers.on_event(0, 0, b, in);
  CHECK(a == b);
  CHECK(numbers.d() == moved.d());

  // made through define_object, its ports are its linked block's
  const auto* made = catalog().find_object("pushed-numbers");
  REQUIRE(made);
  const auto instance = made->make(props);
  const auto* numeric = dynamic_cast<const tk::NumericModel*>(instance.get());
  REQUIRE(numeric);
  CHECK(numeric->input_ids() == std::vector<std::string>{"u"});
  CHECK(numeric->output_ids() == std::vector<std::string>{"h", "v", "bounces", "hu"});
}
