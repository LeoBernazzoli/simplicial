// A plugin for the scratchpad e2e (web/e2e/solver.test.ts): an Integrator in continuous form, as the control
// toolkit's (y' = u, its state the run's to integrate), so a flow on the scratchpad follows the run's solver.
#include <paperboat/toolkit/plugin.hpp>
#include <paperboat/toolkit/registry.hpp>

namespace tk = paperboat::toolkit;

namespace {
struct Integrator final : tk::Block {
  tk::Values step(const tk::Context&, const tk::Values&) override { return {{"y", y}}; }
  tk::Values outputs() const override { return {{"y", y}}; }
  std::size_t states() const override { return 1; }
  std::vector<double> state() const override { return {y}; }
  void set_state(const std::vector<double>& x) override { y = x.at(0); }
  std::vector<double> derivatives(const tk::Context&, const tk::Values& in) const override {
    return {tk::get_or(in, "u")};
  }
  double y = 0;
};

void add(tk::Registry& r) {
  auto t = tk::define_block<Integrator>(
      "continuoustest", {.type = "integrator", .label = "Integrator", .inputs = {{"u"}}, .outputs = {{"y"}}});
  t.def.feedthrough = false;
  r.add(std::move(t));
}
}  // namespace

PAPERBOAT_TOOLKIT_PLUGIN(add)
