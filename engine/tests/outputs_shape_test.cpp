// A wire keeps where it read last (#258): what it reads must follow a source whose output ports come and go.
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

// Gives y = n and, on its odd calls only, z = 10 + n (n: its calls so far): its output ports change every step.
class Blinker final : public tk::Block {
 public:
  tk::Values step(const tk::Context&, const tk::Values&) override {
    ++n_;
    if (n_ % 2 == 1) return {{"y", static_cast<double>(n_)}, {"z", 10.0 + n_}};
    return {{"y", static_cast<double>(n_)}};
  }

 private:
  int n_ = 0;
};

// y = u + z: an absent input reads 0.
class Adder final : public tk::Block {
 public:
  tk::Values step(const tk::Context&, const tk::Values& in) override { return {{"y", tk::get_or(in, "u") + tk::get_or(in, "z")}}; }
  bool stateless() const override { return true; }
};

const tk::Catalog& catalog() {
  static const tk::Registry registry = [] {
    tk::Registry r = rig::registry();
    r.add(tk::define_block<Blinker>("rig", {.type = "blinker", .label = "Blinker", .kind = tk::Kind::Source, .outputs = {{"y"}, {"z"}}}));
    r.add(tk::define_block<Adder>("rig", {.type = "adder", .label = "Adder", .inputs = {{"u"}, {"z"}}, .outputs = {{"y"}}}));
    return r;
  }();
  static const tk::Catalog c = tk::load_descriptor("domain = \"rig\"\nimport = [\"base\", \"math\", \"signal\", \"board\"]\n", registry);
  return c;
}

}  // namespace

TEST_CASE("an input follows its source's outputs as they come and go, and reads 0 while one is absent") {
  const json graph = {
      {"nodes",
       {{{"id", "b"}, {"type", "blinker"}}, {{"id", "a"}, {"type", "adder"}}, {{"id", "g"}, {"type", "graph"}}}},
      {"edges",
       {{{"from", {"b", "y"}}, {"to", {"a", "u"}}}, {{"from", {"b", "z"}}, {"to", {"a", "z"}}}, {{"from", {"a", "y"}}, {"to", {"g", "in"}}}}}};
  const core::Station station{.engine = "test", .catalog = &catalog(), .run = {.dt = 1, .duration = 5, .real_time = false}};
  std::vector<double> seen;
  const auto status = core::run("r", graph, nullptr, station, [](const json&) {}, nullptr, {}, nullptr, nullptr, nullptr, nullptr,
                                nullptr, [&](std::span<const core::Sample> samples) {
                                  for (const auto& s : samples)
                                    if (s.node == "g") seen.push_back(std::get<double>(s.v));
                                });
  REQUIRE(status == "done");
  // calls 1..6: y + z, z only on the odd ones
  CHECK(seen == std::vector<double>{1 + 11, 2, 3 + 13, 4, 5 + 15, 6});
}
