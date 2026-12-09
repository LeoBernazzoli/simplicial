// A Model's outputs as g(t, x, in) (#256, articula#178): what a run reads from its linked block is the
// Model's outputs at the time and state of the pass, with this pass's inputs when it has feedthrough.
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>

#include <cmath>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <vector>

#include "paperboat/core/run.hpp"
#include "paperboat/core/sample.hpp"
#include "paperboat/toolkit/model.hpp"
#include "paperboat/toolkit/registry.hpp"

namespace core = paperboat::core;
namespace tk = paperboat::toolkit;
using core::json;

namespace {

// A tank: x' = u − x, its outputs x, y = x + d·u, u and t. With `through` it says its outputs read its inputs.
// read() gives none of them: a run that reads the tank reads outputs().
struct Tank final : tk::Model {
  explicit Tank(const tk::Values& p)
      : Model({tk::get_or(p, "x0")}), d(tk::get_or(p, "d")), through(tk::get_or(p, "through") != 0) {}
  tk::solve::State derivatives(double, const tk::solve::State& x, const tk::Values& in) const override {
    return {tk::get_or(in, "u") - x[0]};
  }
  tk::Values outputs(double t, const tk::solve::State& x, const tk::Values& in) const override {
    const double u = tk::get_or(in, "u");
    return {{"x", x[0]}, {"y", x[0] + d * u}, {"u", u}, {"t", t}};
  }
  bool feedthrough() const override { return through; }
  std::vector<tk::StateDef> states() const override { return {{.id = "level", .unit = "m"}}; }
  tk::Values read() const override { return {}; }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  double d;
  bool through;
};

// A Model that says nothing beyond its equations: the defaults.
struct Plain final : tk::Model {
  Plain() : Model({1.0, 2.0}) {}
  tk::solve::State derivatives(double, const tk::solve::State& x, const tk::Values&) const override {
    return {x[1], -x[0]};
  }
  tk::Values read() const override { return {{"p", x()[0]}}; }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
};

const tk::Catalog& catalog() {
  static const tk::Registry registry = [] {
    tk::Registry r = tk::builtins();
    r.add(tk::define_object<Tank>("tanks", {.type = "tank",
                                            .label = "Tank",
                                            .props = {{.id = "x0", .default_value = 0},
                                                      {.id = "d", .default_value = 0},
                                                      {.id = "through", .default_value = 0}},
                                            .block = tk::BlockDef{.type = "tank",
                                                                  .label = "Tank",
                                                                  .kind = tk::Kind::Source,
                                                                  .inputs = {{"u"}},
                                                                  .outputs = {{"x"}, {"y"}, {"u"}, {"t"}}}}));
    return r;
  }();
  static const tk::Catalog c = tk::load_descriptor(
      "domain = \"tanks\"\nimport = [\"base\", \"math\", \"signal\", \"continuous\", \"board\"]\n", registry);
  return c;
}

json node(const std::string& id, const std::string& type, json params = json::object()) {
  return {{"id", id}, {"type", type}, {"params", std::move(params)}};
}
json wire(const std::string& a, const std::string& ap, const std::string& b, const std::string& bp) {
  return {{"from", {a, ap}}, {"to", {b, bp}}};
}

// Each sample a run sends, by node and port: (t, value).
using Series = std::map<std::string, std::vector<std::pair<double, double>>>;

Series run(const json& graph, const json& tank_props, const std::string& solver = "rk4", double duration = 1.0) {
  const json station = {{"objects", {{{"id", "tank"}, {"type", "tank"}, {"props", tank_props}}}}};
  const core::Station cfg{
      .engine = "tanks",
      .catalog = &catalog(),
      .run = {.dt = 0.01, .duration = duration, .emit_every = 1, .real_time = false, .solver = solver}};
  Series out;
  std::vector<std::string> errors;
  const core::Records records = [&](std::span<const core::Sample> samples) {
    for (const auto& s : samples)
      if (const double* v = std::get_if<double>(&s.v))
        out[std::string(s.node) + "." + std::string(s.port)].emplace_back(s.t, *v);
  };
  const auto status = core::run(
      "r", graph, station, cfg,
      [&](const json& m) {
        if (m.value("type", "") == "log" && m.value("level", "") == "error") errors.push_back(m.value("text", ""));
      },
      nullptr, {}, nullptr, nullptr, nullptr, nullptr, nullptr, records);
  INFO((errors.empty() ? std::string() : errors.front()));
  REQUIRE(status == "done");
  return out;
}

// A ramp (u = t + 1: no breakpoint inside the run) into the tank, and the tank's four outputs on a Scope.
json ramp_into_tank() {
  return {
      {"nodes", {node("ramp", "ramp", {{"start", -1}}), node("tank", "tank"), node("scope", "scope", {{"inputs", 4}})}},
      {"edges",
       {wire("ramp", "y", "tank", "u"), wire("tank", "x", "scope", "a"), wire("tank", "y", "scope", "b"),
        wire("tank", "u", "scope", "c"), wire("tank", "t", "scope", "d")}}};
}

}  // namespace

TEST_CASE("a Model's defaults: outputs() is read(), no feedthrough, states x1…xn without units, not linear") {
  const Plain plain;
  const tk::solve::State x = {3.0, 4.0};
  const auto out = plain.outputs(0.5, x, {{"u", 1.0}});
  REQUIRE(out.size() == 1);
  CHECK(tk::get_or(out, "p") == 1.0);  // read(): its own state, not x
  CHECK_FALSE(plain.feedthrough());
  const auto states = plain.states();
  REQUIRE(states.size() == 2);
  CHECK(states[0].id == "x1");
  CHECK(states[1].id == "x2");
  CHECK(states[0].unit.empty());
  CHECK_FALSE(plain.linear().has_value());
}

TEST_CASE("a Model with feedthrough gives outputs(t, x, in) with this pass's inputs, at the pass's time") {
  const auto out = run(ramp_into_tank(), {{"d", 0.5}, {"through", 1}});
  const auto& x = out.at("scope.a");
  const auto& y = out.at("scope.b");
  const auto& u = out.at("scope.c");
  const auto& t = out.at("scope.d");
  REQUIRE(u.size() > 50);
  REQUIRE(y.size() == u.size());
  for (std::size_t i = 0; i < u.size(); ++i) {
    INFO("sample " << i << " at t = " << u[i].first);
    // the ramp's value at this pass (u = t + 1 on the run clock), not the last one's, and the outputs at the pass's
    // time (a sample's time is the clock grid's, which the run clock may be an ulp from)
    CHECK(u[i].second == t[i].second + 1);
    CHECK(t[i].second == Catch::Approx(t[i].first).margin(1e-12));
    CHECK(y[i].second == x[i].second + 0.5 * u[i].second);
  }
}

TEST_CASE("a Model without feedthrough gets no inputs for its outputs, and a wire back into it is no loop") {
  json graph = ramp_into_tank();
  const auto out = run(graph, {{"d", 0.5}});
  for (const auto& [t, u] : out.at("scope.c")) CHECK(u == 0.0);
  // its own y into its input: read before the pass, so no algebraic loop
  json loop = {{"nodes", {node("tank", "tank"), node("scope", "scope")}},
               {"edges", {wire("tank", "y", "tank", "u"), wire("tank", "x", "scope", "a")}}};
  CHECK_FALSE(run(loop, {{"d", 0.5}, {"x0", 1}}).at("scope.a").empty());
}

TEST_CASE("a wire from a feedthrough Model's output back to its input is an algebraic loop, solved") {
  // u = 1 − y, y = x + d·u: u = (1 − x) / (1 + d)
  const json graph = {{"nodes",
                       {node("one", "constant", {{"value", 1}}), node("sum", "sum", {{"signs", "+-"}}),
                        node("tank", "tank"), node("scope", "scope")}},
                      {"edges",
                       {wire("one", "y", "sum", "a"), wire("tank", "y", "sum", "b"), wire("sum", "y", "tank", "u"),
                        wire("tank", "x", "scope", "a"), wire("tank", "u", "scope", "b")}}};
  const auto out = run(graph, {{"d", 0.5}, {"through", 1}});
  const auto& x = out.at("scope.a");
  const auto& u = out.at("scope.b");
  REQUIRE(u.size() > 50);
  for (std::size_t i = 0; i < u.size(); ++i) CHECK(u[i].second == Catch::Approx((1 - x[i].second) / 1.5).margin(1e-9));
}

TEST_CASE("a feedthrough Model on the run's solver gives its outputs at the minor steps' states and inputs") {
  // x' = t − x from 0: x = t − 1 + e^−t; y = x + t/2. Its integral to T: T²/2 − T + 1 − e^−T + T²/4.
  const json graph = {
      {"nodes", {node("ramp", "ramp"), node("tank", "tank"), node("int", "integrator"), node("scope", "scope")}},
      {"edges", {wire("ramp", "y", "tank", "u"), wire("tank", "y", "int", "u"), wire("int", "y", "scope", "a")}}};
  const auto out = run(graph, {{"d", 0.5}, {"through", 1}});
  const auto& [T, integral] = out.at("scope.a").back();
  REQUIRE(T == Catch::Approx(1.0));
  CHECK(integral == Catch::Approx(T * T / 2 - T + 1 - std::exp(-T) + T * T / 4).margin(1e-9));
}
