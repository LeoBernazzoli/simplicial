#pragma once

// The station ABI's C++ side (paperboat/system.h, #256): where pb_open finds the station it runs.

#include <functional>
#include <string_view>

#include "paperboat/core/run.hpp"

namespace paperboat::core {

// pb_open's station, from the descriptor's text the host hands in: what a station module's entry gives (its
// `paperboat::main`, run once), or a test's. It outlives every handle. Throws to refuse the descriptor.
using SystemOpener = std::function<const Station&(std::string_view descriptor)>;
void set_system_opener(SystemOpener opener);

// Frees every system and run and forgets the station, so pb_open may be called again (tests).
void close_system();

}  // namespace paperboat::core
