// continuous/state_space: x' = A x + B u, y = C x + D u (s) or
// x[k+1] = A x + B u, y = C x + D u (z).

#include <algorithm>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "common.hpp"
#include "continuous/matrix.hpp"
#include "paperboat/toolkit/solve.hpp"
#include "paperboat/toolkit/number.hpp"

namespace paperboat::toolkit::continuous {
namespace {

class StateSpaceBlock : public Block {
 public:
  StateSpaceBlock(StateSpace model, Vector x0, std::string domain, std::string solver_name)
      : model_(std::move(model)),
        domain_(std::move(domain)),
        solver_name_(std::move(solver_name)),
        x_(std::move(x0)) {
    if (domain_ == "s") solver_ = solve::make(solver_name_);
  }

  // Continuous form (#108, #126): in s on the run's solver, x is the run's to integrate, at its minor
  // steps; step() then gives y and x at it. Without feedthrough (D = 0) a loop may pass through it.
  std::size_t states() const override { return domain_ == "s" && (solver_name_ == "auto" || solver_name_.empty()) ? model_.n : 0; }
  void integrated() override { integrated_ = true; }
  std::vector<double> state() const override { return x_; }
  void set_state(const std::vector<double>& x) override { x_ = x; }
  std::vector<double> derivatives(const Context&, const Values& in) const override { return rate(x_, input(in)); }
  bool feedthrough() const override { return std::ranges::any_of(model_.D.values, [](double d) { return d != 0; }); }
  Values outputs() const override { return {{"y", output(x_, Vector(model_.m, 0.0))}, {"x", x_}}; }

  Values step(const Context& ctx, const Values& in) override {
    const Vector u = input(in);
    if (integrated_) return {{"y", output(x_, u)}, {"x", x_}};
    if (domain_ == "z") {
      Vector y = output(x_, u);
      Vector x = x_;
      Vector next(model_.n, 0.0);
      for (std::size_t r = 0; r < model_.n; ++r) {
        for (std::size_t c = 0; c < model_.n; ++c) next[r] += model_.A(r, c) * x_[c];
        for (std::size_t c = 0; c < model_.m; ++c) next[r] += model_.B(r, c) * u[c];
      }
      x_ = std::move(next);
      return {{"y", std::move(y)}, {"x", std::move(x)}};
    }

    if (model_.n > 0) {
      solve::State state = x_;
      solver_->step(state, ctx.t, ctx.dt, [&](double, const solve::State& x) { return rate(x, u); });
      x_ = std::move(state);
    }
    return {{"y", output(x_, u)}, {"x", x_}};
  }

  // Vector ports as channels: u#0…, y#0… then x#0… (x as itself).
  std::optional<LinearModel> linearize(const Values&) const override {
    const std::size_t n = model_.n, m = model_.m, p = model_.p;
    LinearModel out{.states = n, .A = model_.A.values, .B = model_.B.values};
    for (std::size_t k = 0; k < m; ++k) out.inputs.push_back("u#" + integer_text(k));
    for (std::size_t k = 0; k < p; ++k) out.outputs.push_back("y#" + integer_text(k));
    for (std::size_t k = 0; k < n; ++k) out.outputs.push_back("x#" + integer_text(k));
    out.C = model_.C.values;
    out.D = model_.D.values;
    for (std::size_t k = 0; k < n; ++k) {
      for (std::size_t c = 0; c < n; ++c) out.C.push_back(c == k ? 1.0 : 0.0);
      for (std::size_t c = 0; c < m; ++c) out.D.push_back(0.0);
    }
    out.discrete = domain_ == "z";
    return out;
  }

 private:
  Vector input(const Values& in) const {
    Vector u = as_vector(in, "u");
    if (u.empty()) u.assign(model_.m, 0.0);  // an unconnected input reads as zeros
    if (u.size() != model_.m)
      throw std::invalid_argument("u: expected " + integer_text(model_.m) + " values, got " +
                                  integer_text(u.size()));
    return u;
  }

  solve::State rate(const solve::State& x, const Vector& u) const {  // A x + B u
    solve::State dx(model_.n, 0.0);
    for (std::size_t r = 0; r < model_.n; ++r) {
      for (std::size_t c = 0; c < model_.n; ++c) dx[r] += model_.A(r, c) * x[c];
      for (std::size_t c = 0; c < model_.m; ++c) dx[r] += model_.B(r, c) * u[c];
    }
    return dx;
  }

  Vector output(const Vector& x, const Vector& u) const {
    Vector y(model_.p, 0.0);
    for (std::size_t r = 0; r < model_.p; ++r) {
      for (std::size_t c = 0; c < model_.n; ++c) y[r] += model_.C(r, c) * x[c];
      for (std::size_t c = 0; c < model_.m; ++c) y[r] += model_.D(r, c) * u[c];
    }
    return y;
  }

  StateSpace model_;
  std::string domain_;
  std::string solver_name_;
  solve::State x_;
  std::unique_ptr<solve::Solver> solver_;
  bool integrated_ = false;  // the run integrates x (integrated())
};

}  // namespace

void add_state_space(Registry& registry) {
  auto state_space = make_template(
      "continuous", "state_space", "State space", {"u"}, {"y", "x"},
      {{.id = "A", .type = "matrix", .default_text = "0"},
       {.id = "B", .type = "matrix", .default_text = "1"},
       {.id = "C", .type = "matrix", .default_text = "1"},
       {.id = "D", .type = "matrix", .default_text = "0"},
       {.id = "x0", .type = "matrix", .default_text = ""},
       {.id = "domain", .type = "enum", .default_text = "s", .options = {"s", "z"}},
       solve::param()},
      [](const Values& p, const Config& c) {
        StateSpace model = parse_state_space(p, c);
        Vector x0 = parse_initial_state(p, c, model.n);
        return std::make_unique<StateSpaceBlock>(std::move(model), std::move(x0),
                                                 enum_text(p, c, "domain", {"s", "z"}, "s"),
                                                 param_text(p, c, "solver", "auto"));
      },
      "A state-space model: x' = A x + B u and y = C x + D u for s, or x[k+1] = A x + B u and "
      "y = C x + D u for z. A is n x n, B n x m, C p x n, D p x m, and x0 is the initial state.");
  state_space.def.inputs = {numbers_port("u")};
  state_space.def.outputs = {numbers_port("y"), numbers_port("x")};
  state_space.def.flows = {"signal"};
  state_space.def.elementwise = false;
  state_space.def.feedthrough = true;
  registry.add(std::move(state_space));
}

}  // namespace paperboat::toolkit::continuous
