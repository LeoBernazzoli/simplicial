// continuous/transport_delay: y(t) = u(t − delay), as Simulink's Transport Delay: its initial output until
// then, and the input interpolated linearly between the times it was taken.

#include <deque>
#include <stdexcept>
#include <memory>
#include <utility>

#include "common.hpp"
#include "continuous/compact.hpp"

namespace paperboat::toolkit::continuous {
namespace {

class TransportDelay final : public Block {
 public:
  TransportDelay(double delay, double initial) : delay_(delay), initial_(initial), y_(initial) {}
  Values outputs() const override { return {{"y", y_}}; }
  // A delay of 0 passes its input straight through; any other has no feedthrough, so a loop may pass through it.
  bool feedthrough() const override { return delay_ <= 0; }
  Values step(const Context& ctx, const Values& in) override {
    const double u = get_or(in, "u");
    if (delay_ <= 0) return {{"y", u}};
    history_.emplace_back(ctx.t, u);
    // shortcut: taken at the major steps and read for the next one at t + dt, so a delay shorter than the
    // clock step acts as one clock step; a continuous history (read at the solver's minor steps) can come later
    const double then = ctx.t + ctx.dt - delay_;
    while (history_.size() > 2 && history_[1].first <= then) history_.pop_front();
    y_ = at(then);
    return outputs();
  }

 private:
  double at(double t) const {
    if (history_.empty() || t < history_.front().first - 1e-12) return initial_;
    for (std::size_t i = 1; i < history_.size(); ++i) {
      const auto& [t0, u0] = history_[i - 1];
      const auto& [t1, u1] = history_[i];
      if (t <= t1) return t1 > t0 ? u0 + (u1 - u0) * (t - t0) / (t1 - t0) : u1;
    }
    return history_.back().second;
  }
  double delay_, initial_, y_;
  std::deque<std::pair<double, double>> history_;  // (t, u), oldest first
};

}  // namespace

void add_transport_delay(Registry& registry) {
  auto t = make_template(
      "continuous", "transport_delay", "Transport delay", {"u"}, {"y"},
      {{.id = "delay", .default_value = 1.0, .unit = "s"}, {.id = "initial", .default_value = 0.0}},
      [](const Values& p, const Config&) {
        const double delay = get_or(p, "delay", 1.0);
        if (delay < 0) throw std::invalid_argument("delay: expected 0 or more");
        return std::make_unique<TransportDelay>(delay, get_or(p, "initial"));
      },
      "Its input delay seconds ago (y = u(t − delay)), its initial value until then.");
  t.def.elementwise = true;
  apply_compact_view(t);
  registry.add(std::move(t));
}

}  // namespace paperboat::toolkit::continuous
