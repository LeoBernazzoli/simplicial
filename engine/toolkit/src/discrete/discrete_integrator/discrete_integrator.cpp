// discrete/discrete_integrator: an accumulator at its hits (every sample_time s, or every clock step), forward,
// backward or trapezoidal Euler, with optional limits and a reset input that returns it to initial, as
// Simulink's Discrete-Time Integrator. Moved from the control toolkit (0.2.0), its type and params kept.

#include <algorithm>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>

#include "continuous/matrix.hpp"
#include "discrete/rate.hpp"

namespace paperboat::toolkit::discrete {
namespace {

class DiscreteIntegrator final : public NumericBlock {  // inputs u, reset; output y
 public:
  DiscreteIntegrator(std::string method, double period, double lower, double upper, double initial)
      : method_(std::move(method)),
        sampler_{period},
        lower_(lower),
        upper_(upper),
        initial_(initial),
        y_(initial),
        out_(initial) {}
  void step_into(const Context& ctx, Ports ports) override { ports.out[0] = step_u(ctx, ports.in[0], ports.in[1]); }

 private:
  double step_u(const Context& ctx, double u, double reset) {
    if (reset > 0.5) {
      y_ = out_ = initial_, prev_u_ = u;
      return out_;
    }
    if (!sampler_.due(ctx.t)) return out_;  // hold between samples
    const double T = sampler_.period > 0 ? sampler_.period : ctx.dt;
    if (forward_) out_ = y_, y_ += T * u;  // gives the sum before this sample's input
    else if (backward_) y_ += T * u, out_ = y_;
    else y_ += T * (u + prev_u_) / 2, out_ = y_;
    prev_u_ = u;
    if (lower_ < upper_) y_ = std::clamp(y_, lower_, upper_), out_ = std::clamp(out_, lower_, upper_);
    return out_;
  }

  std::string method_;
  bool forward_ = method_ == "forward", backward_ = method_ == "backward";  // its method, read once
  continuous::Sampler sampler_;
  double lower_, upper_, initial_, y_, out_, prev_u_ = 0.0;
};

}  // namespace

void add_discrete_integrator(Registry& registry) {
  auto t = make_template(
      "discrete", "discrete_integrator", "Discrete integrator", {"u", "reset"}, {"y"},
      {{.id = "method", .type = "enum", .default_text = "forward", .options = {"forward", "backward", "trapezoid"}},
       {.id = "sample_time", .default_value = 0.0, .unit = "s"},
       {.id = "lower", .default_value = 0.0},
       {.id = "upper", .default_value = 0.0},
       {.id = "initial", .default_value = 0.0},
       {.id = "sample_offset", .default_value = 0.0, .unit = "s"}},
      [](const Values& p, const Config& c) -> std::unique_ptr<Block> {
        period_of(p, 0.0);
        return std::make_unique<DiscreteIntegrator>(
            continuous::enum_text(p, c, "method", {"forward", "backward", "trapezoid"}, "forward"),
            get_or(p, "sample_time"), get_or(p, "lower"), get_or(p, "upper"), get_or(p, "initial"));
      },
      "Sums its input times the step (or sample_time): forward, backward or trapezoid. lower < upper "
      "limits it (equal: none); reset > 0.5 returns it to initial.");
  t.def.elementwise = true;
  t.def.view = {.compact = true, .glyph = "Σ", .value = "T {sample_time}"};
  registry.add(std::move(t));
}

}  // namespace paperboat::toolkit::discrete
