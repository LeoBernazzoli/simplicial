#include "paperboat/toolkit/model.hpp"

#include <stdexcept>
#include <variant>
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
    throw std::invalid_argument("a discrete state of " + integer_text(d.size()) + " values for " +
                                integer_text(d_.size()));
  d_.assign(d.begin(), d.end());
}

std::vector<StateDef> Model::discrete_states() const {
  std::vector<StateDef> out;
  out.reserve(d_.size());
  for (std::size_t i = 0; i < d_.size(); ++i) out.push_back({.id = "d" + integer_text(i + 1)});
  return out;
}

void Model::restart() { solver_->restart(); }

std::vector<double> NumericModel::numbers_of(const Values& in) const {
  std::vector<double> u(inputs_.size(), 0.0);
  for (std::size_t i = 0; i < inputs_.size(); ++i)
    if (const auto it = in.find(inputs_[i]); it != in.end())
      if (const double* v = std::get_if<double>(&it->second)) u[i] = *v;  // anything else reads 0, as get_or
  return u;
}

Values NumericModel::values_of(std::span<const double> y) const {
  Values out;
  for (std::size_t j = 0; j < outputs_.size(); ++j) out.emplace(outputs_[j], y[j]);
  return out;
}

solve::State NumericModel::derivatives(double t, const solve::State& x, const Values& in) const {
  solve::State dx(x.size(), 0.0);
  derivatives_into(t, x, numbers_of(in), dx);
  return dx;
}

Values NumericModel::outputs(double t, const solve::State& x, const Values& in) const {
  std::vector<double> y(outputs_.size(), 0.0);
  outputs_into(t, x, numbers_of(in), y);
  return values_of(y);
}

solve::State NumericModel::events(double t, const solve::State& x, const Values& in) const {
  solve::State g(event_count(), 0.0);
  events_into(t, x, numbers_of(in), g);
  return g;
}

void NumericModel::on_event(std::size_t which, double t, solve::State& x, const Values& in) {
  take_event(which, t, x, numbers_of(in));
}

Values NumericModel::read() const {
  std::vector<double> u = held_, y(outputs_.size(), 0.0);
  u.resize(inputs_.size(), 0.0);
  outputs_into(t_, x(), feedthrough() ? u : std::vector<double>(inputs_.size(), 0.0), y);
  return values_of(y);
}

void NumericModel::step(const Context& ctx, const Values& in) {
  held_ = numbers_of(in);
  Model::step(ctx, in);
  t_ = ctx.t + ctx.dt;
}

}  // namespace paperboat::toolkit
