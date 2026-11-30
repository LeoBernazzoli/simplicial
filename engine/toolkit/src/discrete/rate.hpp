#pragma once

// The discrete blocks' shared params: a rate of their own (#126). The run reads sample_time and sample_offset
// (Run::sample_times): a block with sample_time > 0 runs at sample_offset + k·sample_time only.

#include "common.hpp"
#include "continuous/sampler.hpp"

namespace paperboat::toolkit::discrete {

// sample_time (s; 0: the clock step) and sample_offset (s), after the block's own params.
inline std::vector<ParamDef> with_rate(std::vector<ParamDef> params, double sample_time) {
  params.push_back({.id = "sample_time", .default_value = sample_time, .unit = "s"});
  params.push_back({.id = "sample_offset", .default_value = 0.0, .unit = "s"});
  return params;
}

inline double period_of(const Values& p, double fallback) {
  const double ts = get_or(p, "sample_time", fallback);
  if (!(ts >= 0) || !std::isfinite(ts)) throw std::invalid_argument("sample_time: expected 0 or more");
  return ts;
}

}  // namespace paperboat::toolkit::discrete
