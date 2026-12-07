// A station module's entry (station.wasm, #256), linked into the module with the station's own code: the station's
// main() runs unchanged, once, when the host opens the station (pb_open), and its paperboat::main hands the Station
// to the station ABI (paperboat/system.h) instead of serving. The descriptor is the text the host hands in, and a
// run's callback input is the host's paperboat_host.input. Built only for WebAssembly (PAPERBOAT_STATION_MODULE).
#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>

#include <paperboat/toolkit/descriptor.hpp>
#include <paperboat/toolkit/number.hpp>

#include "paperboat/core/run.hpp"
#include "paperboat/core/system.hpp"
#include "paperboat/system.h"

// The station's main(argc, argv), as WebAssembly names it.
extern "C" int __main_argc_argv(int argc, char** argv);

// The host's u(t) for a run's callback input (pb_run_callback).
extern "C" __attribute__((import_module("paperboat_host"), import_name("input"))) double paperboat_host_input(int32_t run, int32_t input,
                                                                                                           double t);
// A page's run (pb_page_run, ABI 2): its messages, its records, and the host's poll for live inputs and a stop.
extern "C" __attribute__((import_module("paperboat_host"), import_name("emit"))) void paperboat_host_emit(int32_t run, const char* text,
                                                                                                        size_t size);
extern "C" __attribute__((import_module("paperboat_host"), import_name("records"))) void paperboat_host_records(int32_t run, int32_t count);
extern "C" __attribute__((import_module("paperboat_host"), import_name("poll"))) int32_t paperboat_host_poll(int32_t run);

namespace paperboat::core {
namespace {
std::optional<Station>& kept() {
  static std::optional<Station> station;
  return station;
}
}  // namespace

// What a station's main() returns (declared in server.hpp, the host's, which this file needn't include): in a
// module, the station kept for the ABI; nothing is served.
int main(const Station& station, int argc, char** argv, int default_port);
int main(const Station& station, int /*argc*/, char** /*argv*/, int /*default_port*/) {
  kept() = station;
  return 0;
}

}  // namespace paperboat::core

namespace {

double host_input(void*, int32_t run, int32_t input, double t) { return paperboat_host_input(run, input, t); }
void host_emit(void*, int32_t run, const char* text, size_t size) { paperboat_host_emit(run, text, size); }
void host_records(void*, int32_t run, int32_t count) { paperboat_host_records(run, count); }
int32_t host_poll(void*, int32_t run) { return paperboat_host_poll(run); }

const paperboat::core::Station& open_station(std::string_view descriptor) {
  namespace core = paperboat::core;
  if (core::kept()) return *core::kept();
  paperboat::toolkit::set_descriptor_text(std::string(descriptor));
  struct Done {
    ~Done() { paperboat::toolkit::set_descriptor_text(std::nullopt); }
  } done;
  char name[] = "station";
  char* argv[] = {name, nullptr};
  const int status = __main_argc_argv(1, argv);
  if (status != 0 || !core::kept())
    throw std::runtime_error("the station's main() ended (" + paperboat::toolkit::integer_text(status) + ") without its station");
  return *core::kept();
}

// Set when the module starts (its _initialize): before the host's first call.
[[maybe_unused]] const bool entry = [] {
  pb_set_host_input(&host_input, nullptr);
  pb_set_page_host(&host_emit, &host_records, &host_poll, nullptr);
  paperboat::core::set_system_opener(&open_station);
  return true;
}();

}  // namespace
