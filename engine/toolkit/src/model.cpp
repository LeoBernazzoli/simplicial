#include "paperboat/toolkit/model.hpp"

#include <stdexcept>
#include <utility>

#include "paperboat/toolkit/number.hpp"

namespace paperboat::toolkit {

namespace {
bool is_auto(std::string_view solver) { return solver.empty() || solver == "auto"; }
}  // namespace

Model::Model(solve::State initial, std::string_view solver)
    : x_(std::move(initial)), solver_(solve::make(solver)), follows_run_(is_auto(solver)) {}

Model::Model(solve::State initial, std::string_view solver, solve::Options options)
    : x_(std::move(initial)), solver_(solve::make(solver, options)), follows_run_(is_auto(solver)) {}

void Model::step(const Context& ctx, const Values& in) {
  solver_->step(x_, ctx.t, ctx.dt, [&](double t, const solve::State& x) { return derivatives(t, x, in); });
}

void Model::set_solver(std::string_view solver) {
  solver_ = solve::make(solver);
  follows_run_ = is_auto(solver);
}

void Model::set_solver(std::string_view solver, solve::Options options) {
  solver_ = solve::make(solver, options);
  follows_run_ = is_auto(solver);
}

std::vector<StateDef> Model::states() const {
  std::vector<StateDef> out;
  out.reserve(x_.size());
  for (std::size_t i = 0; i < x_.size(); ++i) out.push_back({.id = "x" + integer_text(i + 1)});
  return out;
}

void Model::set_d(const solve::State& d) {
  if (d.size() != d_.size())
    throw std::invalid_argument("a discrete state of " + integer_text(d.size()) + " values for " + integer_text(d_.size()));
  d_.assign(d.begin(), d.end());
}

std::vector<StateDef> Model::discrete_states() const {
  std::vector<StateDef> out;
  out.reserve(d_.size());
  for (std::size_t i = 0; i < d_.size(); ++i) out.push_back({.id = "d" + integer_text(i + 1)});
  return out;
}

void Model::restart() { solver_->restart(); }

}  // namespace paperboat::toolkit
