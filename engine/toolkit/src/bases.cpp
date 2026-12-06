#include "paperboat/toolkit/bases.hpp"

#include <algorithm>

namespace paperboat::toolkit {

void Generator::step_into(const Context& ctx, Ports ports) {
  const double t = !ports.in.empty() && ports.wired(0) ? ports.in[0] : ctx.t;  // its one input, t
  if (!ports.out.empty()) ports.out[0] = value(t);
}

BlockDef generator_def(std::string type, std::string label, std::vector<ParamDef> params, std::string output) {
  return {.type = std::move(type),
          .label = std::move(label),
          .kind = Kind::Function,
          .inputs = {{"t"}},
          .outputs = {{std::move(output)}},
          .params = std::move(params),
          .sample_time = "continuous"};  // f(t): at every solver step
}

void Timed::enter(const Context& ctx, const Values& in) {
  done_ = 0;
  p_ = 0;
  first_ = true;
  begin(ctx, in);
}

std::string Timed::tick(const Context& ctx, const Values& in) {
  const double seconds = std::max(seconds_, ctx.dt);
  if (done_ >= seconds - ctx.dt / 2) {
    go(ctx, 1.0);
    return "next";
  }
  done_ += ctx.dt;
  double target = std::min(done_ / seconds, 1.0);
  // A curve's first frame would read what it last said, before this step began: stay at 0.
  if (in.contains("curve")) target = first_ ? 0.0 : std::clamp(get_or(in, "curve"), 0.0, 1.0);
  first_ = false;
  go(ctx, target);
  return "";
}

void Timed::go(const Context& ctx, double p) {
  if (p != p_) advance(ctx, p_, p);
  p_ = p;
}

Values Timed::outputs() const { return {{"progress", seconds_ > 0 ? std::min(done_ / seconds_, 1.0) : 1.0}}; }

BlockDef magic_def(std::string type, std::string label, std::vector<Form> forms, std::vector<ParamDef> params) {
  ParamDef form{.id = "form", .type = "enum", .default_text = forms.at(0).name};
  for (const auto& f : forms) form.options.push_back(f.name);
  params.insert(params.begin(), form);
  return {.type = std::move(type),
          .label = std::move(label),
          .kind = Kind::Function,
          .inputs = forms.at(0).inputs,
          .outputs = forms.at(0).outputs,
          .params = std::move(params),
          .forms = std::move(forms)};
}

BlockDef timed_def(std::string type, std::string label, std::vector<ParamDef> params, Kind kind) {
  if (std::ranges::find(params, std::string("seconds"), &ParamDef::id) == params.end())
    params.push_back({.id = "seconds", .default_value = 1});
  return {.type = std::move(type),
          .label = std::move(label),
          .kind = kind,
          .inputs = {{"in", "step"}, {"curve"}},
          .outputs = {{"next", "step"}, {"progress"}},
          .params = std::move(params)};
}

}  // namespace paperboat::toolkit
