// A NumericBlock, a NumericModel and a block with vector ports that keeps Values (values_ports): no warning.
#include <paperboat/sdk.hpp>

struct Half : paperboat::NumericBlock {
  void step_into(const paperboat::Context&, paperboat::Ports ports) override { ports.out[0] = 0.5 * ports.in[0]; }
};

struct Count : paperboat::Block {
  static constexpr bool values_ports = true;
  paperboat::Values step(const paperboat::Context&, const paperboat::Values& in) override {
    return {{"n", paperboat::get_vector(in, "v") ? 1.0 : 0.0}};
  }
};

struct Decay : paperboat::NumericModel {
  Decay() : paperboat::NumericModel({1.0}) {}
  void derivatives_into(double, std::span<const double> x, std::span<const double>, std::span<double> dx) const override {
    dx[0] = -x[0];
  }
  std::vector<paperboat::Entity> entities(const std::string&, double) const override { return {}; }
};

paperboat::Registry numeric() {
  paperboat::Registry r;
  r.add(paperboat::define_block<Half>("num", {.type = "half", .label = "Half", .inputs = {{"u"}}, .outputs = {{"y"}}}));
  r.add(paperboat::define_block<Count>("num", {.type = "count", .label = "Count", .inputs = {{"v", "vector"}}, .outputs = {{"n"}}}));
  r.add(paperboat::define_object<Decay>("num", {.type = "decay", .label = "Decay", .role = "body"}));
  return r;
}
