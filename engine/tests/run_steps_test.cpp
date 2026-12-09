// A clock run taken a major step at a time (SteppedRun, #256): core::run's run, message for message and sample
// for sample, so a station module's ABI gives the engine's own bits.
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <span>
#include <string>
#include <vector>

#include "paperboat/core/executor.hpp"
#include "paperboat/core/run.hpp"
#include "paperboat/core/sample.hpp"
#include "rig.hpp"

namespace core = paperboat::core;
namespace tk = paperboat::toolkit;
using core::json;

namespace {

const tk::Catalog& catalog() {
  static const tk::Catalog c = tk::load_descriptor(
      "domain = \"rig\"\nimport = [\"base\", \"math\", \"signal\", \"continuous\", \"step\", \"board\"]\n",
      rig::registry());
  return c;
}

json node(const std::string& id, const std::string& type, json params = json::object()) {
  return {{"id", id}, {"type", type}, {"params", std::move(params)}};
}
json wire(const std::string& a, const std::string& ap, const std::string& b, const std::string& bp) {
  return {{"from", {a, ap}}, {"to", {b, bp}}};
}

// What a run sent: its messages, and each sample as its signal message, in the order they came.
struct Sent {
  std::vector<json> log;
  std::string status;
  std::size_t steps = 0;
};

core::Station station_of(double duration) {
  return {.engine = "rig",
          .catalog = &catalog(),
          .run = {.dt = 0.01, .duration = duration, .emit_every = 3, .real_time = false}};
}

Sent whole(const json& graph, const json& station, const json& settings, double duration = 1.0) {
  Sent out;
  const core::Records records = [&](std::span<const core::Sample> samples) {
    for (const auto& s : samples) out.log.push_back(core::signal_message(s));
  };
  out.status = core::run(
      "r", graph, station, station_of(duration), [&](const json& m) { out.log.push_back(m); }, nullptr, {}, settings,
      nullptr, nullptr, nullptr, nullptr, records);
  return out;
}

Sent stepped(const json& graph, const json& station, const json& settings, double duration = 1.0) {
  Sent out;
  const core::Records records = [&](std::span<const core::Sample> samples) {
    for (const auto& s : samples) out.log.push_back(core::signal_message(s));
  };
  core::SteppedRun run(
      "r", graph, station, station_of(duration), [&](const json& m) { out.log.push_back(m); }, settings, nullptr,
      records);
  while (run.step()) ++out.steps;
  out.status = run.status();
  CHECK_FALSE(run.step());  // finished stays finished
  return out;
}

void same(const Sent& a, const Sent& b) {
  CHECK(a.status == b.status);
  REQUIRE(a.log.size() == b.log.size());
  for (std::size_t i = 0; i < a.log.size(); ++i) {
    INFO("message " << i);
    CHECK(a.log[i] == b.log[i]);
  }
}

const json spring_station = {{"objects", {{{"id", "spring-1"}, {"type", "spring"}, {"props", {{"k", 4}, {"x0", 1}}}}}}};

}  // namespace

TEST_CASE("a stepped run is core::run's: a Model on the run's solver, a discrete PD and a Scope") {
  const json graph = {{"nodes", {node("spring-1", "spring"), node("pd", "pd"), node("scope", "scope")}},
                      {"edges",
                       {wire("spring-1", "x", "pd", "e"), wire("pd", "u", "spring-1", "force"),
                        wire("spring-1", "x", "scope", "a"), wire("spring-1", "v", "scope", "b")}}};
  for (const char* solver : {"rk4", "euler", "rk45", "cvode"}) {
    INFO(solver);
    const json settings = {{"solver", solver}};
    const auto a = whole(graph, spring_station, settings);
    const auto b = stepped(graph, spring_station, settings);
    CHECK(a.status == "done");
    CHECK(b.steps > 50);
    same(a, b);
  }
}

TEST_CASE("a stepped run is core::run's when an adaptive solver sets the steps and events end them") {
  // a sine integrated by rk45's own steps, and a bouncing ball whose floor ends steps (#114)
  const json sine = {
      {"nodes", {node("sine", "sine"), node("int", "integrator"), node("scope", "scope")}},
      {"edges", {wire("sine", "y", "int", "u"), wire("int", "y", "scope", "a"), wire("sine", "y", "scope", "b")}}};
  same(whole(sine, nullptr, {{"solver", "rk45"}}, 3.0), stepped(sine, nullptr, {{"solver", "rk45"}}, 3.0));
  const json ball_station = {{"objects", {{{"id", "ball-1"}, {"type", "ball"}, {"props", {{"h0", 1}}}}}}};
  const json ball = {{"nodes", {node("ball-1", "ball"), node("scope", "scope")}},
                     {"edges", {wire("ball-1", "h", "scope", "a")}}};
  same(whole(ball, ball_station, {{"solver", "rk45"}}, 2.0), stepped(ball, ball_station, {{"solver", "rk45"}}, 2.0));
}

TEST_CASE("a stepped run fails as core::run does: bad settings, a bad graph, a block that throws") {
  const json graph = {{"nodes", {node("sine", "sine"), node("scope", "scope")}},
                      {"edges", {wire("sine", "y", "scope", "a")}}};
  same(whole(graph, nullptr, {{"dt", -1}}), stepped(graph, nullptr, {{"dt", -1}}));
  const json unknown = {{"nodes", {node("what", "no_such_block")}}, {"edges", json::array()}};
  const auto a = whole(unknown, nullptr, nullptr);
  CHECK(a.status == "failed");
  same(a, stepped(unknown, nullptr, nullptr));
  // a matrix inverse of a singular matrix throws in the pass
  const json singular = {
      {"nodes",
       {node("m", "matrix_constant", {{"values", "1 1; 1 1"}}), node("inv", "inverse"), node("disp", "display")}},
      {"edges", {wire("m", "y", "inv", "a"), wire("inv", "y", "disp", "in")}}};
  const auto c = whole(singular, nullptr, nullptr);
  CHECK(c.status == "failed");
  same(c, stepped(singular, nullptr, nullptr));
}

TEST_CASE("a Step flow can't be taken a step at a time: it fails at once and says why") {
  const json graph = {{"nodes", {node("start", "start"), node("say", "say")}},
                      {"edges", {wire("start", "next", "say", "in")}}};
  std::vector<json> log;
  core::SteppedRun run("r", graph, nullptr, station_of(1.0), [&](const json& m) { log.push_back(m); });
  CHECK(run.unsupported());
  CHECK(run.status() == "failed");
  CHECK_FALSE(run.step());
  REQUIRE_FALSE(log.empty());
  CHECK(log.back()["type"] == "run.finished");
  CHECK(std::ranges::any_of(log, [](const json& m) {
    return m.value("level", "") == "error" && m.value("text", "").find("Step flow") != std::string::npos;
  }));
}
