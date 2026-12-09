// Samples leave the run core as flat records (#255); the host writes them as today's `signal` messages, byte
// for byte (the page and records read them).
#include <catch2/catch_test_macros.hpp>

#include <cstdint>
#include <limits>
#include <map>
#include <set>
#include <span>
#include <string>
#include <vector>

#include "paperboat/core/run.hpp"
#include "paperboat/core/sample.hpp"
#include "rig.hpp"

using paperboat::core::as_signal_messages;
using paperboat::core::json;
using paperboat::core::Sample;
using paperboat::core::signal_message;

TEST_CASE("a sample is the signal message the protocol has: a number, a vector, text, an index") {
  CHECK(signal_message({.node = "scope", .port = "", .t = 0.25, .v = 1.5}).dump() ==
        R"({"node":"scope","t":0.25,"type":"signal","v":1.5})");
  CHECK(signal_message({.node = "d", .port = "", .t = 1.0, .v = std::vector<double>{1, 2}}).dump() ==
        R"({"node":"d","t":1.0,"type":"signal","v":[1.0,2.0]})");
  CHECK(signal_message({.node = "d", .port = "", .t = 0, .v = std::string("2 × 2 matrix: 1, 0; 0, 1")}).dump() ==
        R"({"node":"d","t":0.0,"type":"signal","v":"2 × 2 matrix: 1, 0; 0, 1"})");
  // a run-once Graph plotting a vector by index: t is the index, a whole number
  CHECK(signal_message({.node = "g", .port = "", .t = 3, .index = true, .v = 0.5}).dump() ==
        R"({"node":"g","t":3,"type":"signal","v":0.5})");
  CHECK(signal_message({.node = "m", .port = "b", .t = 0.5, .v = 2.0}).dump() ==
        R"({"node":"m","port":"b","t":0.5,"type":"signal","v":2.0})");
}

TEST_CASE("a vector's components come from its port: ids, and units where it has them") {
  paperboat::toolkit::PortDef port;
  port.components = {{.id = "x", .unit = "m"}, {.id = "v", .unit = ""}};
  CHECK(signal_message({.node = "s", .port = "", .t = 0, .v = std::vector<double>{1, 2}, .components = &port}).dump() ==
        R"({"components":[{"id":"x","unit":"m"},{"id":"v"}],"node":"s","t":0.0,"type":"signal","v":[1.0,2.0]})");
  paperboat::toolkit::PortDef plain;
  CHECK_FALSE(signal_message({.node = "s", .port = "", .v = std::vector<double>{1}, .components = &plain})
                  .contains("components"));
}

TEST_CASE("a NaN in a sample is null, whatever its sign") {
  const double nan = std::numeric_limits<double>::quiet_NaN();
  CHECK(signal_message({.node = "s", .port = "", .v = -nan}).dump() ==
        R"({"node":"s","t":0.0,"type":"signal","v":null})");
  CHECK(signal_message({.node = "s", .port = "", .v = std::vector<double>{nan, 1}}).dump() ==
        R"({"node":"s","t":0.0,"type":"signal","v":[null,1.0]})");
}

TEST_CASE("as_signal_messages sends each record, in order, as its message") {
  std::vector<json> sent;
  const auto records = as_signal_messages([&](const json& m) { sent.push_back(m); });
  const std::vector<Sample> samples = {{.node = "a", .port = "", .v = 1.0}, {.node = "b", .port = "", .v = 2.0}};
  records(std::span<const Sample>(samples));
  REQUIRE(sent.size() == 2);
  CHECK(sent[0]["node"] == "a");
  CHECK(sent[1]["v"] == 2.0);
}

TEST_CASE("a run's own Records sink gets every sample, in order with its messages, and emit gets no signal") {
  namespace tk = paperboat::toolkit;
  static const tk::Catalog catalog = tk::load_descriptor(
      "domain = \"samples\"\nimport = [\"base\", \"math\", \"signal\", \"board\"]\n", rig::registry());
  const auto node = [](const std::string& id, const std::string& type, json params = json::object()) {
    return json{{"id", id}, {"type", type}, {"params", std::move(params)}};
  };
  const auto wire = [](const std::string& a, const std::string& ap, const std::string& b, const std::string& bp) {
    return json{{"from", {a, ap}}, {"to", {b, bp}}};
  };
  // a Scope sampling every pass (a vector with component units on one input, a number on the other), and a
  // Display of a vector and of a matrix, sampled once per frame
  const json graph = {{"nodes",
                       {node("sine", "sine", {{"amplitude", 2}, {"frequency", 0.5}}), node("int", "integrator"),
                        node("mux", "mux", {{"names", "x v"}, {"units", "m m/s"}}), node("scope", "scope"),
                        node("disp", "display"), node("eye", "identity", {{"n", 2}}), node("mdisp", "display")}},
                      {"edges",
                       {wire("sine", "y", "int", "u"), wire("int", "y", "mux", "x"), wire("sine", "y", "mux", "v"),
                        wire("mux", "y", "scope", "a"), wire("sine", "y", "scope", "b"), wire("mux", "y", "disp", "in"),
                        wire("eye", "y", "mdisp", "in")}}};
  const paperboat::core::Station station{
      .engine = "test", .catalog = &catalog, .run = {.dt = 0.01, .duration = 0.2, .emit_every = 3, .real_time = false}};

  std::vector<json> by_default;
  REQUIRE(paperboat::core::run("r", graph, nullptr, station, [&](const json& m) { by_default.push_back(m); }, nullptr,
                               {}) == "done");

  // the same run with a sink: each batch is written into the log where it arrives, so the log is what a host
  // reading records and messages in turn would have
  std::vector<json> log;
  std::size_t batches = 0, signals_emitted = 0;
  std::map<std::uint32_t, std::set<std::string>> by_series;  // each series' (node, port) pairs: one each (#258)
  std::map<std::string, std::set<std::uint32_t>> series_of;  // and each pair's series: one each
  const paperboat::core::Records records = [&](std::span<const Sample> samples) {
    ++batches;
    for (const auto& sample : samples) {
      log.push_back(signal_message(sample));  // the port is read while the run holds it
      const auto pair = std::string(sample.node) + "." + std::string(sample.port);
      by_series[sample.series].insert(pair);
      series_of[pair].insert(sample.series);
    }
  };
  REQUIRE(paperboat::core::run(
              "r", graph, nullptr, station,
              [&](const json& m) {
                if (m["type"] == "signal") ++signals_emitted;
                log.push_back(m);
              },
              nullptr, {}, nullptr, nullptr, nullptr, nullptr, nullptr, records) == "done");

  CHECK(signals_emitted == 0);
  // the Scope's two inputs, the Display and the matrix Display: four series, each one (node, port) pair
  CHECK(series_of.size() == 4);
  CHECK(by_series.size() == 4);
  for (const auto& [series, pairs] : by_series) CHECK(pairs.size() == 1);
  for (const auto& [pair, series] : series_of) CHECK(series.size() == 1);
  CHECK(batches > 1);
  const auto signals = std::ranges::count_if(by_default, [](const json& m) { return m["type"] == "signal"; });
  CHECK(signals > 20);  // a sample per pass and per frame: the comparison below has something to compare
  // each frame's samples go out before that frame's messages: the Display's sample before its run.progress
  std::vector<std::string> order;  // "d" a Display sample, "p" a run.progress, in the order they arrived
  for (const auto& m : log) {
    if (m["type"] == "signal" && m["node"] == "disp") order.emplace_back("d");
    if (m["type"] == "run.progress") order.emplace_back("p");
  }
  REQUIRE(order.size() >= 4);
  for (std::size_t i = 0; i + 1 < order.size(); i += 2) {
    INFO("frame " << i / 2);
    CHECK(order[i] == "d");
    CHECK(order[i + 1] == "p");
  }
  REQUIRE(log.size() == by_default.size());
  for (std::size_t i = 0; i < log.size(); ++i) {
    INFO("message " << i);
    CHECK(log[i] == by_default[i]);
  }
}

TEST_CASE("a run as fast as it can sends its progress when it moves visibly, not every frame") {
  namespace tk = paperboat::toolkit;
  static const tk::Catalog catalog = tk::load_descriptor(
      "domain = \"progress\"\nimport = [\"base\", \"math\", \"signal\", \"board\"]\n", rig::registry());
  const json graph = {{"nodes",
                       {{{"id", "sine"}, {"type", "sine"}, {"params", json::object()}},
                        {{"id", "disp"}, {"type", "display"}, {"params", json::object()}}}},
                      {"edges", {{{"from", {"sine", "y"}}, {"to", {"disp", "in"}}}}}};
  // 10,000 frames: a frame every step
  const paperboat::core::Station station{
      .engine = "test", .catalog = &catalog, .run = {.dt = 0.001, .duration = 10, .emit_every = 1, .real_time = false}};
  std::vector<double> fractions;
  std::size_t frames = 0;
  REQUIRE(paperboat::core::run(
              "r", graph, nullptr, station,
              [&](const json& m) {
                if (m["type"] == "run.progress") fractions.push_back(m["fraction"]);
              },
              nullptr, {}, nullptr, nullptr, nullptr, nullptr, nullptr,
              [&](std::span<const Sample> samples) { frames += samples.size(); }) == "done");
  CHECK(frames > 9000);
  // a thousandth of the run apart at least, so about a thousand, and the end
  CHECK(fractions.size() > 900);
  CHECK(fractions.size() <= 1002);
  REQUIRE(!fractions.empty());
  CHECK(fractions.back() == 1.0);
  for (std::size_t i = 1; i < fractions.size(); ++i)
    if (fractions[i] < 1) CHECK(fractions[i] - fractions[i - 1] >= 1e-3);  // the end goes out however close it is
}
