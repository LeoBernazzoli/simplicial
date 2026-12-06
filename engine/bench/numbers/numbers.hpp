// QA's two Articula stations on NumericModel (#258), as Articula's generator will emit them: the bench's
// pid-position-numbers and modelica-pid-numbers fixtures run them in place of the Values Models.
#pragma once

#include <paperboat/sdk.hpp>

namespace motor_msd_lumped_numbers {
void register_motor_msd_lumped(paperboat::Registry& registry);
}  // namespace motor_msd_lumped_numbers

namespace motor_msdpid_numbers {
void register_motor_msdpid(paperboat::Registry& registry);
}  // namespace motor_msdpid_numbers
