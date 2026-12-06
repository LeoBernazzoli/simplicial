#pragma once

// A station object that is a system of differential equations: give its state and its
// equations, and a solver advances it each clock step. It still reads (its linked block's
// outputs) and draws itself; it never steps by hand.
//
//   struct Mass final : paperboat::Model {
//     explicit Mass(const paperboat::Values& p)
//         : Model({paperboat::get_or(p, "x0"), 0.0}, paperboat::get_text(p, "solver", "auto")),
//           k_(paperboat::get_or(p, "k")) {}
//     paperboat::solve::State derivatives(double, const paperboat::solve::State& x,
//                                         const paperboat::Values& in) const override {
//       return {x[1], paperboat::get_or(in, "force") - k_ * x[0]};
//     }
//     paperboat::Values read() const override { return {{"x", x()[0]}, {"v", x()[1]}}; }
//     …
//   };

#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "paperboat/toolkit/solve.hpp"
#include "paperboat/toolkit/station.hpp"

namespace paperboat::toolkit {

// One state of a Model, as a system's caller names it (paperboat/system.h): an id and its unit, if any.
struct StateDef {
  std::string id = {};
  std::string unit = {};
};

class Model : public StationObject {
 public:
  // Its initial state, and the solver that advances it (solve::names(); "auto": the run's,
  // with the run's options unless given).
  explicit Model(solve::State initial, std::string_view solver = "auto");
  Model(solve::State initial, std::string_view solver, solve::Options options);

  // dx/dt at time t in state x, under the linked block's inputs (unwired ones absent).
  virtual solve::State derivatives(double t, const solve::State& x, const Values& in) const = 0;

  // Its outputs, g(t, x, in) (#256): what its linked block gives, at time t in state x under the linked block's
  // inputs. A run reads them at every pass and at the solver's minor steps, at the pass's time and state. With
  // no feedthrough (below), `in` is empty: the outputs come from the time and state alone. The default is read().
  virtual Values outputs(double /*t*/, const solve::State& /*x*/, const Values& /*in*/) const { return read(); }
  // Whether its outputs read its inputs (g depends on u). A run then gives the linked block's outputs after the
  // blocks that feed it, with this pass's inputs, and a wire from its outputs back to its inputs is an algebraic
  // loop. The default is none: its outputs are read before the pass, as a station object's always were.
  virtual bool feedthrough() const { return false; }
  // Its states' names and units, in the order of x(). The default: x1, x2… without units.
  virtual std::vector<StateDef> states() const;
  // x' = A x + B u, y = C x + D u exactly, for a linear Model (a linear station): its matrices over the linked
  // block's inputs and outputs (LinearModel's order). The default: not linear.
  virtual std::optional<LinearModel> linear() const { return std::nullopt; }

  // Advances the state over the clock step with the solver; the inputs hold through it.
  void step(const Context& ctx, const Values& in) override;

  // The state now.
  const solve::State& x() const { return x_; }

  // Whether its solver is the run's ("auto"): the run then integrates it with the flow's other
  // continuous states, evaluating continuous blocks at the solver's minor steps (#108).
  // A Model that changes its own state (a bounce, a reset) does it through events, below: the run
  // then never calls step().
  bool follows_run() const { return follows_run_; }

  // Events (#114, as Simulink's zero crossings and CVODE's rootfinding): functions of time, state and inputs
  // whose sign change is an event. A run on its solver locates one inside a step, ends the step there, and
  // calls on_event with the event's index, the time and the state there, which it may change (a bounce
  // reverses a velocity), as it may change its discrete state (discrete(), below); the solver then starts
  // afresh. events() gives the same number of functions on every call (the station ABI's PB_EVENTS counts them
  // once). None (the default): it has none. A Model on a solver of its own steps itself and has no events
  // located.
  virtual solve::State events(double /*t*/, const solve::State& /*x*/, const Values& /*in*/) const { return {}; }
  virtual void on_event(std::size_t /*which*/, double /*t*/, solve::State& /*x*/, const Values& /*in*/) {}
  // Its state, set by a run that integrates it (#108).
  void set_x(const solve::State& x) { x_.assign(x.begin(), x.end()); }

  // Its discrete state (articula#183): the values a hybrid Model holds between events, outside x. They are a
  // Modelica model's Integer, Boolean and discrete Real variables, its held relations and its when-conditions,
  // each as a double. Only the constructor and on_event change them; derivatives(), outputs(), events() and
  // read() read them through d(). No solver integrates them or sees them in its error control, and states(),
  // linear() and the ABI's PB_STATES leave them out. None (the default): an ODE Model.
  const solve::State& d() const { return d_; }
  // Sets it, as a host restoring a saved state does. The size must be d()'s, else std::invalid_argument.
  void set_d(const solve::State& d);
  // Puts back a d saved earlier, whatever d's size is now: the station ABI's undo of an event that failed
  // after resizing it (which breaks discrete()'s contract), so the host's PB_DISCRETE stays d()'s size.
  void restore_d(solve::State d) { d_ = std::move(d); }
  // Its discrete states' names and units, in d()'s order. The default: d1, d2… without units.
  virtual std::vector<StateDef> discrete_states() const;

  // Change the solver advancing this model.
  void set_solver(std::string_view solver);
  void set_solver(std::string_view solver, solve::Options options);

  // Start the solver afresh, as after the equations change (a parameter tuned, a switch). The
  // implicit solvers otherwise keep the history of the equations they started with.
  void restart();

  // The step its solver would take next (solve::Solver::next_step): 0 for a fixed-step one.
  double next_step() const { return solver_->next_step(); }

 protected:
  // For a model that changes its own state between steps (a bounce, a reset).
  solve::State& state() { return x_; }
  // For the constructor (its initial discrete state, sized there once) and on_event (an event changes its
  // values, never its size: the station ABI refuses an event that resizes it, and a run doesn't check).
  solve::State& discrete() { return d_; }

 private:
  solve::State x_;
  solve::State d_;
  std::unique_ptr<solve::Solver> solver_;
  bool follows_run_ = false;
};

}  // namespace paperboat::toolkit
