// NumericBlock (#258, E1): a block of numbers on spans, run by the engine with no map per call, and its Values forms
// as adapters (an analysis, lanes, a Step flow) by the ports its instance has.
#include <stdexcept>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>

#include "paperboat/core/run.hpp"
#include "paperboat/core/sample.hpp"
#include "rig.hpp"

namespace core = paperboat::core;
namespace tk = paperboat::toolkit;
using core::json;

namespace {

// y = a − 2·b, and wired = 1 when b is wired (an unwired input reads 0)
struct Mix final : tk::NumericBlock {
  void step_into(const tk::Context&, tk::Ports ports) override {
    ports.out[0] = ports.in[0] - 2 * ports.in[1];
    ports.out[1] = ports.wired(1) ? 1 : 0;
  }
  bool stateless() const override { return true; }
};

// A running total of u, without feedthrough: y is the total before this step's u.
struct Total final : tk::NumericBlock {
  void step_into(const tk::Context&, tk::Ports ports) override { total += ports.in[0]; }
  void outputs_into(std::span<double> out) const override { out[0] = total; }
  bool feedthrough() const override { return false; }
  double total = 0;
};

const tk::Catalog& catalog() {
  static const tk::Registry registry = [] {
    tk::Registry r = rig::registry();
    r.add(tk::define_block<Mix>("rig", {.type = "mix", .label = "Mix", .inputs = {{"a"}, {"b"}}, .outputs = {{"y"}, {"wired"}}}));
    r.add(tk::define_block<Total>(
        "rig", {.type = "total", .label = "Total", .inputs = {{"u"}}, .outputs = {{"y"}}, .feedthrough = false}));
    return r;
  }();
  static const tk::Catalog c = tk::load_descriptor("domain = \"rig\"\nimport = [\"base\", \"math\", \"signal\", \"board\"]\n", registry);
  return c;
}

const tk::CatalogEntry& entry(const std::string& type) {
  for (const auto& e : catalog().entries)
    if (e.def.type == type) return e;
  throw std::logic_error("no " + type);
}

std::vector<double> run_graph(const json& graph, const std::string& shown) {
  const core::Station station{.engine = "test", .catalog = &catalog(), .run = {.dt = 1, .duration = 3, .real_time = false}};
  std::vector<double> seen;
  const auto status = core::run("r", graph, nullptr, station, [](const json&) {}, nullptr, {}, nullptr, nullptr, nullptr, nullptr,
                                nullptr, [&](std::span<const core::Sample> samples) {
                                  for (const auto& s : samples)
                                    if (s.node == shown) seen.push_back(std::get<double>(s.v));
                                });
  REQUIRE(status == "done");
  return seen;
}

json node(const std::string& id, const std::string& type, json params = json::object()) {
  return {{"id", id}, {"type", type}, {"params", std::move(params)}};
}
json wire(const std::string& from, const std::string& out, const std::string& to, const std::string& in) {
  return {{"from", {from, out}}, {"to", {to, in}}};
}

}  // namespace

TEST_CASE("a numeric block runs on numbers in port order, an unwired input 0") {
  const json graph = {{"nodes", {node("c", "constant", {{"value", 5}}), node("m", "mix"), node("g", "graph"), node("w", "graph")}},
                      {"edges", {wire("c", "y", "m", "a"), wire("m", "y", "g", "in"), wire("m", "wired", "w", "in")}}};
  CHECK(run_graph(graph, "g") == std::vector<double>{5, 5, 5, 5});
  CHECK(run_graph(graph, "w") == std::vector<double>{0, 0, 0, 0});
}

TEST_CASE("a numeric block without feedthrough gives its outputs before its inputs, and takes them after") {
  const json graph = {{"nodes", {node("c", "constant", {{"value", 2}}), node("t", "total"), node("g", "graph")}},
                      {"edges", {wire("c", "y", "t", "u"), wire("t", "y", "g", "in")}}};
  CHECK(run_graph(graph, "g") == std::vector<double>{0, 2, 4, 6});
}

TEST_CASE("a numeric block's Values forms are adapters, by the ports its instance has") {
  const tk::Context ctx;
  auto mix = entry("mix").make({}, {});
  const auto numbers = [](const tk::Values& v) {
    std::vector<std::pair<std::string, double>> out;
    for (const auto& [k, x] : v) out.emplace_back(k, std::get<double>(x));
    return out;
  };
  using Numbers = std::vector<std::pair<std::string, double>>;
  CHECK(numbers(mix->step(ctx, {{"a", 7.0}, {"b", 1.0}})) == Numbers{{"wired", 1}, {"y", 5}});
  CHECK(numbers(mix->step(ctx, {{"a", 7.0}})) == Numbers{{"wired", 0}, {"y", 7}});  // b absent: 0, not wired
  CHECK(numbers(mix->step(ctx, {{"a", 7.0}, {"b", std::string("x")}})) == Numbers{{"wired", 1}, {"y", 7}});  // not a number: 0
  // A Sum's ports are as its signs make them: a, b, c for "+-+".
  auto sum = entry("sum").make({}, {{"signs", "+-+"}});
  CHECK(numbers(sum->step(ctx, {{"a", 1.0}, {"b", 2.0}, {"c", 4.0}})) == Numbers{{"y", 3}});
  // A total without feedthrough: outputs() from its state, step() taking its input.
  auto total = entry("total").make({}, {});
  total->step(ctx, {{"u", 3.0}});
  CHECK(numbers(total->outputs()) == Numbers{{"y", 3}});
}

TEST_CASE("a numeric block called by Values before its ports are set says so") {
  Mix mix;
  CHECK_THROWS_AS(mix.step(tk::Context{}, {{"a", 1.0}}), std::logic_error);
}
