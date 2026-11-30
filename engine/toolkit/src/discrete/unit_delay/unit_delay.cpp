// discrete/unit_delay: z⁻¹, as Simulink's Unit Delay: its input at its last hit, its initial value before.
// Any value, not only numbers. No feedthrough: a loop may pass through it.

#include <cmath>
#include <memory>
#include <stdexcept>

#include "discrete/rate.hpp"

namespace paperboat::toolkit::discrete {
namespace {

class UnitDelay final : public Block {
 public:
  explicit UnitDelay(double initial) : y_(initial) {}
  Values outputs() const override { return {{"y", y_}}; }
  Values step(const Context&, const Values& in) override {  // after the pass, at its hits: what it gives next
    const auto u = in.find("u");
    y_ = u == in.end() ? Value{0.0} : u->second;
    return {};
  }

 private:
  Value y_;
};

}  // namespace

void add_unit_delay(Registry& registry) {
  auto t = make_template(
      "discrete", "unit_delay", "Unit delay", {"u"}, {"y"}, with_rate({{.id = "initial", .default_value = 0.0}}, 0.0),
      [](const Values& p, const Config&) -> std::unique_ptr<Block> {
        period_of(p, 0.0);
        return std::make_unique<UnitDelay>(get_or(p, "initial"));
      },
      "Its input at its last hit (z⁻¹), its initial value before: every sample_time s, or the clock step (0).");
  t.def.inputs[0].type = t.def.outputs[0].type = "any";
  t.def.feedthrough = false;
  t.def.view = {.compact = true, .glyph = "z⁻¹", .value = "{sample_time} s"};
  registry.add(std::move(t));
}

}  // namespace paperboat::toolkit::discrete
