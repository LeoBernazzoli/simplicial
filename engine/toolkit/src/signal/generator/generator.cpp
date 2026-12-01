// signal/generator: The parent: f(t) as an expression `f` (config, or a text param a user edits) over t and

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "common.hpp"
#include "paperboat/toolkit/bases.hpp"
#include "paperboat/toolkit/expression.hpp"

namespace paperboat::toolkit::signal {
namespace {

// f(t) from an expression over t, the block's number params (Sine, Step…), and its
// wired inputs (f(t)).
class Expression final : public Block {
 public:
  Expression(const BlockDef& def, const Values& params, const Config& config)
      : f_(text_of(config), names(def, text_of(config))),
        params_(params),
        values_(f_.variables().size(), 0.0),
        break_at_(over_params(config, "break_at")),
        break_every_(over_params(config, "break_every")) {}

  Values step(const Context& ctx, const Values& in) override {
    clocked_ = !in.contains("t");
    double t = clocked_ ? ctx.t : get_or(in, "t");
    // at its breaks (a Step's jump, a Square's edge, #126): the value past one a step starts on, and before the
    // one it ends on
    if (clocked_ && break_at_) t = breaks_.at(t, ctx.minor, [this](double x) { return next_breakpoint(x); });
    const auto& vars = f_.variables();
    for (std::size_t i = 0; i < vars.size(); ++i) {
      if (vars[i] == "t") values_[i] = t;
      else if (params_.contains(vars[i])) values_[i] = get_or(params_, vars[i]);
      else values_[i] = get_or(in, vars[i]);
    }
    return {{"y", f_(values_)}};
  }
  // On the run's clock, its next break: break_at, then every break_every after (none: only the one), where the
  // run ends a step (#126), as at a Pulse's edge.
  double next_breakpoint(double t) const override {
    constexpr double none = std::numeric_limits<double>::infinity();
    if (!clocked_ || !break_at_) return none;
    const double at = of_params(*break_at_), every = break_every_ ? of_params(*break_every_) : 0;
    const double eps = 1e-9 * std::max(1.0, std::abs(t));
    if (t < at - eps) return at;
    if (!(every > 0)) return none;
    return at + (std::floor((t + eps - at) / every) + 1) * every;
  }
  bool stateless() const override { return true; }  // f(t): values_ is scratch, not state

  // For a block with `inputs_from` (f(t)), any free name in `text` is an input; for a
  // fixed-formula generator (Sine, Step…), only `t` and the block's number/enum params.
  static std::vector<std::string> names(const BlockDef& def, std::string_view text) {
    if (!def.inputs_from.empty()) return toolkit::Expression::free_names(text);
    std::vector<std::string> out{"t"};
    for (const auto& p : def.params)
      if (p.is_number() || p.type == "enum") out.push_back(p.id);  // an enum by its index
    return out;
  }
  static std::string text_of(const Config& config, const std::string& key = "f") {
    auto it = config.find(key);
    return it == config.end() ? "" : it->second;
  }
  // A break time, an expression over the params (config `break_at`, `break_every`), if the definition has one
  static std::optional<toolkit::Expression> over_params(const Config& config, const std::string& key) {
    const auto text = text_of(config, key);
    if (text.empty()) return std::nullopt;
    return toolkit::Expression(text, toolkit::Expression::free_names(text));
  }

 private:
  double of_params(const toolkit::Expression& e) const {
    std::vector<double> v;
    for (const auto& name : e.variables()) v.push_back(get_or(params_, name));
    return e(v);
  }
  toolkit::Expression f_;
  Values params_;
  std::vector<double> values_;
  std::optional<toolkit::Expression> break_at_, break_every_;
  bool clocked_ = true;
  Breaks breaks_;
};

}  // namespace

void add_generator(Registry& registry) {
  // The parent: f(t) as an expression `f` (config, or a text param a user edits) over t and
  // the params a definition adds. Not in a palette by itself.
  Template generator;
  generator.name = "signal/generator";
  generator.def = generator_def("generator", "Generator");
  generator.def.elementwise = true;
  // each variable a vector or a number, element by element
  generator.config = {{"f", "0"}};
  generator.extendable = true;
  generator.abstract = true;
  generator.check = [](const BlockDef& def, const Config& config) {
    try {
      const auto text = Expression::text_of(config);
      const toolkit::Expression f(text, Expression::names(def, text));
    } catch (const ExpressionError& err) {
      throw ExpressionError("f: " + std::string(err.what()));
    }
    for (const char* key : {"break_at", "break_every"}) {  // over the params only
      const auto text = Expression::text_of(config, key);
      if (text.empty()) continue;
      auto params = Expression::names(def, text);
      std::erase(params, "t");
      try {
        const toolkit::Expression e(text, params);
      } catch (const ExpressionError& err) {
        throw ExpressionError(std::string(key) + ": " + err.what());
      }
    }
  };
  // Each definition on it makes its own Template (a copy); fixed-formula generators check
  // their names at load time, while `inputs_from` blocks take any free names in `f`.
  generator.make = [](const Values& params, const Config& config) -> std::unique_ptr<Block> {
    BlockDef def;
    def.inputs_from = "f";
    try {
      return std::make_unique<Expression>(def, params, config);
    } catch (const ExpressionError& err) {
      throw ExpressionError("f: " + std::string(err.what()));
    }
  };
  registry.add(std::move(generator));
}

}  // namespace paperboat::toolkit::signal
