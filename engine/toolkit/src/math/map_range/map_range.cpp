// math/map_range.

#include <algorithm>
#include <cmath>
#include <numbers>
#include <random>

#include "common.hpp"
#include "math/map_range/icon.hpp"
#include "math/arithmetic_shared.hpp"

namespace paperboat::toolkit::math {

void add_map_range(Registry& registry) {
  // math/map_range
  add_pointwise(registry,
                make_template("math", "map_range", "Map Range", {"u", "in_min", "in_max", "out_min", "out_max"}, {"y"},
                              {{.id = "in_min", .default_value = 0.0, .type = "number"},
                               {.id = "in_max", .default_value = 1.0, .type = "number"},
                               {.id = "out_min", .default_value = 0.0, .type = "number"},
                               {.id = "out_max", .default_value = 100.0, .type = "number"},
                               {.id = "clamp", .default_value = 0.0, .type = "boolean"}},
                              [](const Values& p, const Config&) {
                                double p_in_min = get_or(p, "in_min", 0.0), p_in_max = get_or(p, "in_max", 1.0);
                                double p_out_min = get_or(p, "out_min", 0.0), p_out_max = get_or(p, "out_max", 100.0);
                                bool clamp_val = get_or(p, "clamp", 0.0) != 0.0;
                                // on numbers (#258): an unwired range input takes its param, as a Values block finds it absent
                                return NumericStateless::on_ports([=](const Context&, Ports ports) {
                                  const auto in = ports.in;
                                  const double u = in[0];
                                  const double in_lo = ports.wired(1) ? in[1] : p_in_min;
                                  const double in_hi = ports.wired(2) ? in[2] : p_in_max;
                                  const double out_lo = ports.wired(3) ? in[3] : p_out_min;
                                  const double out_hi = ports.wired(4) ? in[4] : p_out_max;
                                  if (in_lo == in_hi) {
                                    ports.out[0] = out_lo;
                                    return;
                                  }
                                  double t = (u - in_lo) / (in_hi - in_lo);
                                  if (clamp_val) t = std::clamp(t, 0.0, 1.0);
                                  ports.out[0] = out_lo + t * (out_hi - out_lo);
                                });
                              },
                              "Maps u linearly from [in_min, in_max] to [out_min, out_max].",
                              {.compact = true, .glyph = "ramp", .value = "{out_min}…{out_max}", .icon = ramp_icon()}));
}

}  // namespace paperboat::toolkit::math
