// math/hypot.

#include <algorithm>
#include <cmath>
#include <numbers>
#include <random>

#include "common.hpp"
#include "math/arithmetic_shared.hpp"

namespace paperboat::toolkit::math {

void add_hypot(Registry& registry) {
  // math/hypot
  add_pointwise(registry, make_template("math", "hypot", "Hypot", {"a", "b"}, {"y"}, {},
                                        [](const Values&, const Config&) {
                                          return std::make_unique<NumericStateless>(
                                              [](const Context&, std::span<const double> in, std::span<double> out) {
                                                out[0] = std::hypot(in[0], in[1]);  // a, b (unwired: 0)
                                              });
                                        },
                                        "Computes the Euclidean distance hypot(a, b) = sqrt(a*a + b*b).",
                                        {.compact = true, .glyph = "hypot"}));
}

}  // namespace paperboat::toolkit::math
