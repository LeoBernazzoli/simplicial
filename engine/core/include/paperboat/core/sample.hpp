#pragma once

// A monitor's sample as a flat record (#255): how samples leave the run core. A run hands its samples to a
// `Records` sink, never as JSON; the host writes them as the protocol's `signal` messages
// (signal_message, as_signal_messages). A station module (W2) can pass its own sink and give the records to its
// host through its ABI. The JSON writer still links into the run core: Run falls back to it when no sink is given,
// until W2 moves that default to the host.
//
// A sample holds no string of its own (#258): its node and port are views of the run's graph, good while the run
// lasts (as `components` is), and `series` numbers the (node, port) pair, so a sink that keeps names keys them on it.
// A sink copies what it keeps past the run.

#include <cstddef>
#include <functional>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include <nlohmann/json.hpp>
#include <paperboat/toolkit/block.hpp>

namespace paperboat::core {

using json = nlohmann::json;

struct Sample {
  std::string_view node;  // the monitor (or the block with an instrument) that shows it
  std::string_view port;  // the input it came in by, for a monitor with several (sample_per_input); "" for `in`
  double t = 0;      // the run's time; a run-once Graph's x
  bool index = false;  // t is a whole index (a run-once Graph plotting a vector by index)
  std::variant<double, std::vector<double>, std::string> v = 0.0;  // a number, a vector, a readout's text
  // A vector's component names and units: the output port it came from, if that names them. The port is the
  // run's graph's, so it lives as long as the run; a sink reads it before it returns.
  const toolkit::PortDef* components = nullptr;
  // The run's number for (node, port): from 0, one per monitor input (or instrument) that can sample, the same for
  // the whole run. Two samples of one run have the same series exactly when their node and port are the same.
  std::uint32_t series = 0;
};
using Samples = std::vector<Sample>;

// Where a run's samples go, in order with what it emits: called before the next message is emitted.
using Records = std::function<void(std::span<const Sample> samples)>;

// The host's side: a sample as the protocol's `signal` message (paperboat-0.schema.json). A NaN is null.
json signal_message(const Sample& sample);
// A Records sink that sends each sample through `emit` as its `signal` message.
Records as_signal_messages(std::function<void(const json&)> emit);

}  // namespace paperboat::core
