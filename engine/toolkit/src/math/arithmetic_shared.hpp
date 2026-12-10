#pragma once

// Shared by several math blocks.

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <random>

#include "common.hpp"

namespace paperboat::toolkit::math {

// Pointwise: each takes vectors too, element by element (#164).
inline void add_pointwise(Registry& registry, Template t) {
  t.def.elementwise = true;
  registry.add(std::move(t));
}

// A random block's seed: the `seed` param when it is given (not 0), else one drawn from the machine, never 0, so the
// flow run again with the seed it reports (Block::seed) draws the same numbers.
inline std::uint64_t random_seed(double given) {
  if (given != 0.0) return static_cast<std::uint64_t>(given);
  std::random_device device;
  std::uint64_t drawn = 0;
  while (drawn == 0) drawn = device();
  return drawn;
}

}  // namespace paperboat::toolkit::math
