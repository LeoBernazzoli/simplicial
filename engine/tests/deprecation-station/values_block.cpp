// A Values block of numbers (deprecated, #258): define_block names it with a deprecation warning, at this file's line.
#include <paperboat/sdk.hpp>

struct HalfOnValues : paperboat::Block {
  paperboat::Values step(const paperboat::Context&, const paperboat::Values& in) override {
    return {{"y", 0.5 * paperboat::get_or(in, "u", 0.0)}};
  }
};

paperboat::Registry blocks() {
  paperboat::Registry r;
  r.add(paperboat::define_block<HalfOnValues>("depr", {.type = "half", .label = "Half", .inputs = {{"u"}}, .outputs = {{"y"}}}));
  return r;
}
