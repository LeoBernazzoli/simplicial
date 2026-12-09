// discrete/relay: a switch with hysteresis, as Simulink's Relay: on once its input reaches on_at, off once it
// falls to off_at; it starts off. Its mode changes only at a major step (never while the solver tries a point
// inside one), and on_at and off_at are zero crossings, so on a solver a step ends where it switches. Moved from
// the control toolkit (0.2.0), its type and params kept.

#include <memory>
#include <stdexcept>

#include "common.hpp"

namespace paperboat::toolkit::discrete {
namespace {

class Relay final : public NumericBlock {  // input u, output y
 public:
  Relay(double on_at, double off_at, double on, double off) : on_at_(on_at), off_at_(off_at), on_(on), off_(off) {}
  void step_into(const Context& ctx, Ports ports) override {
    const double u = ports.in[0];
    if (!ctx.minor) {
      if (u >= on_at_) on_now_ = true;
      else if (u <= off_at_) on_now_ = false;
    }
    ports.out[0] = on_now_ ? on_ : off_;
  }
  std::size_t zero_crossing_count() const override { return 2; }
  void zero_crossings_into(const Context&, std::span<const double> in, std::span<double> g) const override {
    g[0] = in[0] - on_at_;
    g[1] = in[0] - off_at_;
  }

 private:
  double on_at_, off_at_, on_, off_;
  bool on_now_ = false;
};

}  // namespace

void add_relay(Registry& registry) {
  auto t = make_template(
      "discrete", "relay", "Relay", {"u"}, {"y"},
      {{.id = "on_at", .default_value = 0.1},
       {.id = "off_at", .default_value = -0.1},
       {.id = "on_value", .default_value = 1.0},
       {.id = "off_value", .default_value = 0.0}},
      [](const Values& p, const Config&) -> std::unique_ptr<Block> {
        const double on_at = get_or(p, "on_at", 0.1), off_at = get_or(p, "off_at", -0.1);
        if (off_at > on_at) throw std::invalid_argument("off_at: expected at most on_at");
        return std::make_unique<Relay>(on_at, off_at, get_or(p, "on_value", 1.0), get_or(p, "off_value"));
      },
      "A switch with hysteresis: on_value once the input reaches on_at, off_value once it falls to off_at.");
  // a function of its input and a mode that changes only at major steps: evaluated with the continuous blocks
  t.def.sample_time = "continuous";
  t.def.view = {
      .compact = true,
      .value = "{off_at}…{on_at}",
      .icon = nlohmann::json::parse(
          R"({"w":1,"h":1,"g":[{"t":"line","p":[[10,50],[90,50]],"stroke":"muted","weight":"thin"},{"t":"line","p":[[50,10],[50,90]],"stroke":"muted","weight":"thin"},{"t":"line","p":[[10,75],[60,75],[60,25],[90,25]]},{"t":"line","p":[[90,25],[40,25],[40,75],[10,75]],"weight":"thin"}]})")};
  registry.add(std::move(t));
}

}  // namespace paperboat::toolkit::discrete
