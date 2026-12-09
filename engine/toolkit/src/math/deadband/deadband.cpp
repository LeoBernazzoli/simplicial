// math/deadband.

#include <algorithm>
#include <cmath>
#include <numbers>
#include <random>

#include "common.hpp"
#include "math/arithmetic_shared.hpp"

namespace paperboat::toolkit::math {

void add_deadband(Registry& registry) {
  // math/deadband
  add_pointwise(registry,
                make_template("math", "deadband", "Deadband", {"u"}, {"y"},
                              {{.id = "width", .default_value = 0.1, .type = "number"}},
                              [](const Values& p, const Config&) {
                                double width = get_or(p, "width", 0.1);
                                return std::make_unique<NumericStateless>(
                                    [width](const Context&, std::span<const double> in, std::span<double> out) {
                                      double u = in[0];
                                      double y = 0.0;
                                      if (std::abs(u) > width) {
                                        y = (u > 0.0) ? (u - width) : (u + width);
                                      }
                                      out[0] = y;
                                    });
                              },
                              "Suppresses signals within [-width, +width].",
                              {.compact = true, .glyph = "deadband", .value = "{width}"}));
}

}  // namespace paperboat::toolkit::math
