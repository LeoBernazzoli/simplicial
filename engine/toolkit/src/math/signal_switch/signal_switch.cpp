// math/signal_switch: as Simulink's Switch: u1 when u2 meets the criterion (u2 ≥ threshold, u2 > threshold or
// u2 ≠ 0), else u3. Where u2 meets it is a zero crossing, so on a solver a step ends where it switches. (The
// board's Switch is the user's on/off; this one switches signals.)

#include <memory>
#include <string>

#include "common.hpp"
#include "continuous/matrix.hpp"
#include "math/arithmetic_shared.hpp"

namespace paperboat::toolkit::math {
namespace {

// Which input it passes is a mode, as a Relay's (#158 review): it changes only at a major step (where a crossing
// of the criterion ends one), and holds while the solver tries a point inside a step.
class SignalSwitch final : public Block {
 public:
  SignalSwitch(double threshold, int kind) : threshold_(threshold), kind_(kind) {}
  Values step(const Context& ctx, const Values& in) override {
    const double u2 = get_or(in, "u2");
    if (!ctx.minor || !known_)
      pass_ = kind_ == 2 ? u2 != 0 : kind_ == 1 ? u2 > threshold_ : u2 >= threshold_, known_ = true;
    return {{"y", get_or(in, pass_ ? "u1" : "u3")}};
  }
  bool stateless() const override { return true; }  // its mode is u2's again at the next major step
  std::vector<double> zero_crossings(const Context&, const Values& in) const override {
    return {get_or(in, "u2") - (kind_ == 2 ? 0 : threshold_)};
  }

 private:
  double threshold_;
  int kind_;
  bool pass_ = false, known_ = false;
};

}  // namespace

void add_signal_switch(Registry& registry) {
  static const std::vector<std::string> criteria = {"u2 >= threshold", "u2 > threshold", "u2 != 0"};
  auto t = make_template(
      "math", "signal_switch", "Signal switch", {"u1", "u2", "u3"}, {"y"},
      {{.id = "threshold", .default_value = 0.0},
       {.id = "criterion", .type = "enum", .default_text = criteria.front(), .options = criteria}},
      [](const Values& p, const Config& c) {
        const double threshold = get_or(p, "threshold");
        const std::string criterion = continuous::enum_text(p, c, "criterion", criteria, criteria.front());
        const int kind = criterion == criteria[2] ? 2 : criterion == criteria[1] ? 1 : 0;
        return std::make_unique<SignalSwitch>(threshold, kind);
      },
      "u1 when u2 meets the criterion (u2 ≥ threshold by default), else u3.");
  t.def.view = {
      .compact = true,
      .value = "{threshold}",
      .icon = nlohmann::json::parse(
          R"({"w":1,"h":1,"g":[{"t":"line","p":[[10,25],[40,25]]},{"t":"line","p":[[10,75],[40,75]]},{"t":"line","p":[[40,25],[70,50],[90,50]]},{"t":"line","p":[[10,50],[30,50]],"stroke":"muted","weight":"thin"}]})")};
  add_pointwise(registry, std::move(t));
}

}  // namespace paperboat::toolkit::math
