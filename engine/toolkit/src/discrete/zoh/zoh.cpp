// discrete/zoh: sample and hold, as Simulink's Zero-Order Hold. It takes its input every sample_time s (with
// sample_offset) and holds it. Moved from the control toolkit (0.2.0), its type and params kept.

#include <memory>
#include <stdexcept>

#include "discrete/rate.hpp"

namespace paperboat::toolkit::discrete {
namespace {

class Zoh final : public NumericBlock {  // input u, output y
 public:
  explicit Zoh(double period) : sampler_{period} {}
  void step_into(const Context& ctx, Ports ports) override {
    if (sampler_.due(ctx.t)) y_ = ports.in[0];  // the run calls it at its hits; a Step flow, every step
    ports.out[0] = y_;
  }

 private:
  continuous::Sampler sampler_;
  double y_ = 0.0;
};

}  // namespace

void add_zoh(Registry& registry) {
  auto t = make_template(
      "discrete", "zoh", "Zero-order hold", {"u"}, {"y"}, with_rate({}, 0.1),
      [](const Values& p, const Config&) -> std::unique_ptr<Block> {
        if (period_of(p, 0.1) <= 0) throw std::invalid_argument("sample_time: expected more than 0");
        return std::make_unique<Zoh>(get_or(p, "sample_time", 0.1));
      },
      "Samples its input every sample_time and holds it: what a digital controller sees.");
  t.def.elementwise = true;
  t.def.view = {.compact = true, .glyph = "ZOH", .value = "{sample_time} s"};
  registry.add(std::move(t));
}

}  // namespace paperboat::toolkit::discrete
