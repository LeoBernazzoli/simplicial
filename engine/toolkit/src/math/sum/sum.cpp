// math/sum: Sum: one input per sign in `signs` ("+-+": a − b + c), ids a, b, c…

#include <algorithm>
#include <cmath>
#include <numbers>
#include <random>

#include "common.hpp"
#include "math/sum/icon.hpp"
#include "math/arithmetic_shared.hpp"

namespace paperboat::toolkit::math {

void add_sum(Registry& registry) {
  // Sum: one input per sign in `signs` ("+-+": a − b + c), ids a, b, c…
  auto sum = make_template("math", "sum", "Sum", {"a", "b"}, {"y"},
                           {ParamDef{.id = "signs", .type = "text", .default_text = "++"}},
                           [](const Values&, const Config& text) {
                             const auto signs = parse_signs(text.contains("signs") ? text.at("signs") : "");
                             return std::make_unique<NumericStateless>(
                                 [=](const Context&, std::span<const double> in, std::span<double> out) {
                                   double y = 0;  // its inputs a, b, c… in order, one per sign
                                   for (std::size_t i = 0; i < signs.size() && i < in.size(); ++i)
                                     y += signs[i] * in[i];
                                   out[0] = y;
                                 });
                           },
                           "Adds a and b.", {.compact = true, .glyph = "plus", .icon = plus_icon()});
  sum.def.ports_from = "signs";
  add_pointwise(registry, std::move(sum));
}

}  // namespace paperboat::toolkit::math
