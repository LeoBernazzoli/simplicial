#pragma once

// Private to the toolkit: helpers each package uses to define and register its templates.

#include <algorithm>
#include <cmath>
#include <functional>
#include <span>
#include <limits>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "paperboat/toolkit/registry.hpp"

namespace paperboat::toolkit {

// A stateless block: outputs depend only on the clock and the inputs.
class Stateless : public Block {
 public:
  using Fn = std::function<Values(const Context&, const Values&)>;
  using Crossings = std::function<std::vector<double>(const Context&, const Values&)>;
  explicit Stateless(Fn fn, Crossings crossings = {}) : fn_(std::move(fn)), crossings_(std::move(crossings)) {}
  Values step(const Context& ctx, const Values& in) override { return fn_(ctx, in); }
  bool stateless() const override { return true; }
  std::vector<double> zero_crossings(const Context& ctx, const Values& in) const override {
    return crossings_ ? crossings_(ctx, in) : std::vector<double>{};
  }

 private:
  Fn fn_;
  Crossings crossings_;
};

// A block of numbers with no state (#258): `fn` gives its outputs from its inputs, both in port order; `crossings`,
// if given, its `count` zero crossings. The numeric form of Stateless.
class NumericStateless : public NumericBlock {
 public:
  using Fn = std::function<void(const Context&, std::span<const double> in, std::span<double> out)>;
  using Crossings = std::function<void(const Context&, std::span<const double> in, std::span<double> g)>;
  explicit NumericStateless(Fn fn, std::size_t count = 0, Crossings crossings = {})
      : fn_(std::move(fn)), count_(count), crossings_(std::move(crossings)) {}
  // One that reads which inputs are wired (an unwired one taking a param instead): `fn` on its Ports.
  using PortsFn = std::function<void(const Context&, Ports ports)>;
  static std::unique_ptr<NumericStateless> on_ports(PortsFn fn) {
    auto block = std::make_unique<NumericStateless>(Fn{});
    block->ports_fn_ = std::move(fn);
    return block;
  }
  void step_into(const Context& ctx, Ports ports) override {
    if (ports_fn_) ports_fn_(ctx, ports);
    else fn_(ctx, ports.in, ports.out);
  }
  bool stateless() const override { return true; }
  std::size_t zero_crossing_count() const override { return count_; }
  void zero_crossings_into(const Context& ctx, std::span<const double> in, std::span<double> g) const override {
    if (crossings_) crossings_(ctx, in, g);
  }

 private:
  Fn fn_;
  PortsFn ports_fn_;
  std::size_t count_;
  Crossings crossings_;
};

// Where a block whose output jumps at times known ahead (its breakpoints: a Pulse's edges, a Step's jump) is
// evaluated at t (#126): just past the break a major step lands on, and at the start of the step after it,
// since the clock can reach a break a rounding short; and just before the coming one, at the end of a step
// that ends there. `next_after(t)`: the block's next breakpoint after t (infinity: none).
struct Breaks {
  double prev = -std::numeric_limits<double>::infinity(), next = std::numeric_limits<double>::infinity();
  template <class NextAfter>
  double at(double t, bool minor, NextAfter next_after) {
    const double eps = 1e-9 * std::max(1.0, std::abs(t));
    if (!minor) {
      if (const double b = next_after(t - 2 * eps); b <= t + eps) prev = b;  // on a break
      next = next_after(std::max(t, prev));
    }
    // past a break by 1e-12 relative: more than the rounding in f(t) (a Square's frequency·t), and too little to
    // show in a Ramp's corner
    if (t <= prev + eps) return std::max(t, prev + 1e-12 * std::max(1.0, std::abs(prev)));
    if (t >= next - eps) return next - eps;
    return t;
  }
};

// A <package>/<type> function template with signal ports.
inline Template make_template(const std::string& package, std::string type, std::string label,
                              std::vector<std::string> inputs, std::vector<std::string> outputs,
                              std::vector<ParamDef> params, decltype(Template::make) make,
                              std::string description = {}, View view = {}) {
  Template t;
  t.name = package + "/" + type;
  t.def.type = std::move(type);
  t.def.label = std::move(label);
  t.def.kind = Kind::Function;
  for (auto& id : inputs) t.def.inputs.push_back({std::move(id)});
  for (auto& id : outputs) t.def.outputs.push_back({std::move(id)});
  t.def.params = std::move(params);
  t.def.description = std::move(description);
  t.def.view = std::move(view);
  t.make = std::move(make);
  return t;
}

}  // namespace paperboat::toolkit
