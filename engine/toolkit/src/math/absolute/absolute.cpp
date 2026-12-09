// math/absolute.

#include <algorithm>
#include <cmath>
#include <numbers>
#include <random>

#include "common.hpp"
#include "math/absolute/icon.hpp"
#include "math/arithmetic_shared.hpp"

namespace paperboat::toolkit::math {

void add_absolute(Registry& registry) {
  // math/absolute
  add_pointwise(
      registry,
      make_template("math", "absolute", "Absolute", {"u"}, {"y"}, {},
                    [](const Values&, const Config&) {
                      return std::make_unique<NumericStateless>(
                          [](const Context&, std::span<const double> in, std::span<double> out) {
                            out[0] = std::abs(in[0]);
                          },
                          1, [](const Context&, std::span<const double> in, std::span<double> g) { g[0] = in[0]; });
                    },
                    "Computes the absolute value of u.", {.compact = true, .glyph = "abs", .icon = abs_icon()}));
}

}  // namespace paperboat::toolkit::math
