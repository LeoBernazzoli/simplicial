// The parity fixtures' own station (#257): a linear plant and a model of maths-library calls, written for the bench.
#pragma once

#include <paperboat/sdk.hpp>

namespace parity {

// Adds the linear-plant and maths-model station objects (and their linked blocks) to `registry`.
void register_parity(paperboat::Registry& registry);

}  // namespace parity
