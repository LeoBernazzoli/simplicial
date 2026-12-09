// signal/pulse: as Simulink's Pulse Generator (time based): amplitude for width % of each period, from `delay`
// on, else 0. On the run's clock its edges are breakpoints, so on a solver a step ends at each one; on a wired
// time `t`, they are zero crossings.

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>
#include <stdexcept>

#include "common.hpp"
#include "paperboat/toolkit/bases.hpp"

namespace paperboat::toolkit::signal {
namespace {

// On or off is a mode, as a Relay's (#158 review): it changes only at a major step (one ends at each edge), and
// holds while the solver tries a point inside a step, so an Integrator after it is exact on any solver, fixed-step
// too.
class Pulse final : public Block {
 public:
  Pulse(double amplitude, double period, double width, double delay)
      : amplitude_(amplitude), period_(period), width_(width / 100), delay_(delay) {}
  Values step(const Context& ctx, const Values& in) override {
    clocked_ = !in.contains("t");
    const double t = clocked_ ? ctx.t : get_or(in, "t");
    // at a major step on an edge (a breakpoint), the value past it (#126)
    if (!ctx.minor || !known_) {
      const double at = clocked_ ? breaks_.at(t, false, [this](double x) { return next_breakpoint(x); }) : t;
      on_ = at >= delay_ && phase(at) < width_, known_ = true;
    }
    return {{"y", on_ ? amplitude_ : 0.0}};
  }
  bool stateless() const override { return true; }  // its mode is its input's and t's again at the next major step
  // On the run's clock: its next edge, a rise at delay + k·period or a fall a width later (#158 review: a pulse
  // shorter than an adaptive step has both edges inside it, so no crossing would see it).
  double next_breakpoint(double t) const override {
    if (!clocked_) return std::numeric_limits<double>::infinity();
    const double eps = 1e-9 * std::max(1.0, std::abs(t));
    if (t < delay_ - eps) return delay_;
    const double k = std::floor((t + eps - delay_) / period_);
    const double rise = delay_ + k * period_, fall = rise + width_ * period_;
    return fall > t + eps ? fall : rise + period_;
  }
  // On a wired t: the start (t − delay) and, within a period, the phase past the width: its rising edge is where
  // the phase wraps (+ to −), its falling edge where it passes the width (− to +)
  std::vector<double> zero_crossings(const Context&, const Values& in) const override {
    if (!in.contains("t")) return {};
    const double t = get_or(in, "t");
    return {t - delay_, phase(t) - width_};
  }

 private:
  double phase(double t) const {
    const double p = std::fmod((t - delay_) / period_, 1.0);
    return p < 0 ? p + 1 : p;
  }
  double amplitude_, period_, width_, delay_;
  bool on_ = false, known_ = false, clocked_ = true;
  Breaks breaks_;
};

}  // namespace

void add_pulse(Registry& registry) {
  Template t;
  t.name = "signal/pulse";
  t.def = generator_def("pulse", "Pulse",
                        {{.id = "amplitude", .default_value = 1.0},
                         {.id = "period", .default_value = 1.0, .unit = "s"},
                         {.id = "width", .default_value = 50.0, .unit = "%"},
                         {.id = "delay", .default_value = 0.0, .unit = "s"}});
  t.def.description = "A pulse train: amplitude for width % of each period, from delay on.";
  t.def.view = {
      .compact = true,
      .value = "{period} s · {width} %",
      .icon = nlohmann::json::parse(
          R"({"w":1,"h":1,"g":[{"t":"line","p":[[10,75],[90,75]],"stroke":"muted","weight":"thin"},{"t":"line","p":[[10,75],[25,75],[25,25],[45,25],[45,75],[65,75],[65,25],[85,25],[85,75],[90,75]]}]})")};
  t.make = [](const Values& p, const Config&) -> std::unique_ptr<Block> {
    const double period = get_or(p, "period", 1.0), width = get_or(p, "width", 50.0);
    if (!(period > 0)) throw std::invalid_argument("period: expected more than 0");
    if (!(width >= 0 && width <= 100)) throw std::invalid_argument("width: expected 0 to 100 (% of the period)");
    return std::make_unique<Pulse>(get_or(p, "amplitude", 1.0), period, width, get_or(p, "delay"));
  };
  registry.add(std::move(t));
}

}  // namespace paperboat::toolkit::signal
