// A Values Model (deprecated, #258): define_object names it with a deprecation warning, at this file's line.
#include <paperboat/sdk.hpp>

struct DecayOnValues : paperboat::Model {
  DecayOnValues() : paperboat::Model({1.0}) {}
  paperboat::solve::State derivatives(double, const paperboat::solve::State& x, const paperboat::Values&) const override {
    return {-x[0]};
  }
  paperboat::Values read() const override { return {}; }
  std::vector<paperboat::Entity> entities(const std::string&, double) const override { return {}; }
};

paperboat::Registry objects() {
  paperboat::Registry r;
  r.add(paperboat::define_object<DecayOnValues>("depr", {.type = "decay", .label = "Decay", .role = "body"}));
  return r;
}
