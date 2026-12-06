// The host's JSON for a run's flat sample records (sample.hpp, #255). Kept beside the run so every native
// caller (the session, the CLI's headless run, the tests) writes the same messages. It still links into the run
// core, as Run's default sink, until W2 moves that default to the host.
#include "paperboat/core/sample.hpp"

#include <utility>

namespace paperboat::core {

json signal_message(const Sample& sample) {
  json message = {{"type", "signal"}, {"node", sample.node}};
  if (sample.index) message["t"] = static_cast<std::size_t>(sample.t);
  else message["t"] = sample.t;
  std::visit([&](const auto& v) { message["v"] = v; }, sample.v);
  if (sample.components != nullptr && !sample.components->components.empty()) {
    json components = json::array();
    for (const auto& component : sample.components->components) {
      json c = {{"id", component.id}};
      if (!component.unit.empty()) c["unit"] = component.unit;
      components.push_back(std::move(c));
    }
    message["components"] = std::move(components);
  }
  if (!sample.port.empty()) message["port"] = sample.port;
  return message;
}

Records as_signal_messages(std::function<void(const json&)> emit) {
  return [emit = std::move(emit)](std::span<const Sample> samples) {
    for (const auto& sample : samples) emit(signal_message(sample));
  };
}

}  // namespace paperboat::core
