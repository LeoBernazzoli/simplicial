// discrete/rate_transition: between rates, as Simulink's Rate Transition: it takes its input at its own hits
// (every sample_time s, with sample_offset; 0: the clock step) and holds it (`hold`, Simulink's data integrity
// only), or gives the one it took at its previous hit (`delay`, Simulink's deterministic transfer: one period
// late, its initial value first). With `delay` it has no feedthrough, so a loop between rates may pass through it.

#include <memory>
#include <stdexcept>
#include <string>

#include "continuous/matrix.hpp"
#include "discrete/rate.hpp"

namespace paperboat::toolkit::discrete {
namespace {

class RateTransition final : public Block {
 public:
  RateTransition(bool delay, double initial) : delay_(delay), y_(initial) {}
  bool feedthrough() const override { return !delay_; }
  Values outputs() const override { return {{"y", y_}}; }
  // at its hits (the run holds its output between): hold gives its input now; delay takes it after the pass, so
  // what it gives at a hit is what it took at the previous one
  Values step(const Context&, const Values& in) override {
    y_ = get_or(in, "u");
    return delay_ ? Values{} : outputs();
  }

 private:
  bool delay_;
  double y_;
};

}  // namespace

void add_rate_transition(Registry& registry) {
  auto t = make_template(
      "discrete", "rate_transition", "Rate transition", {"u"}, {"y"},
      with_rate({{.id = "mode", .type = "enum", .default_text = "hold", .options = {"hold", "delay"}},
                 {.id = "initial", .default_value = 0.0}},
                0.1),
      [](const Values& p, const Config& c) -> std::unique_ptr<Block> {
        period_of(p, 0.1);
        return std::make_unique<RateTransition>(continuous::enum_text(p, c, "mode", {"hold", "delay"}, "hold") == "delay",
                                                get_or(p, "initial"));
      },
      "Between rates: takes its input at its own hits and holds it, or (delay) gives the one from its previous hit.");
  t.def.elementwise = true;
  t.def.view = {.compact = true, .glyph = "RT", .value = "{sample_time} s"};
  registry.add(std::move(t));
}

}  // namespace paperboat::toolkit::discrete
