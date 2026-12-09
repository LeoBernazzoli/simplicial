#pragma once

// The continuous blocks' compact plates, in one table: a glyph or a drawn view.icon (the 0..100,
// 5-grid primitives of paperboat-shared icon.ts) and the caption's value. The registration
// helpers (add_designed) and the blocks apply it, so a block
// gets its plate by its type alone. Blocks not listed keep the full card.
#include <string_view>

#include <nlohmann/json.hpp>

#include "paperboat/toolkit/registry.hpp"

namespace paperboat::toolkit::continuous {

inline View compact_view(std::string_view type) {
  struct Row {
    std::string_view type, glyph, value, icon;
  };
  static constexpr Row rows[] = {
      {"integrator", "∫", "x₀ {initial}", R"()"},
      {"derivative", "", "τ {tau}",
       R"({"w":1,"h":1,"g":[{"t":"text","x":50,"y":30,"s":"d","size":15,"font":"mono"},{"t":"line","p":[[30,50],[70,50]]},{"t":"text","x":50,"y":70,"s":"dt","size":15,"font":"mono"}]})"},
      {"transfer_fn", "", "",
       R"({"w":2,"h":1,"g":[{"t":"text","x":50,"y":30,"s":"{num:poly}","size":13,"font":"mono"},{"t":"line","p":[[10,50],[90,50]]},{"t":"text","x":50,"y":70,"s":"{den:poly}","size":13,"font":"mono"}]})"},
      {"transport_delay", "", "{delay} s",
       R"({"w":1,"h":1,"g":[{"t":"line","p":[[10,75],[90,75]],"stroke":"muted","weight":"thin"},{"t":"line","p":[[10,60],[25,40],[40,60]],"stroke":"muted","dash":"dash"},{"t":"line","p":[[50,60],[65,40],[80,60]]},{"t":"line","p":[[25,25],[55,25]],"weight":"thin"},{"t":"line","p":[[50,20],[55,25],[50,30]],"weight":"thin"}]})"},
      {"pid", "", "{kp} · {ki} · {kd}",
       R"({"w":1,"h":1,"g":[{"t":"text","x":50,"y":50,"s":"PID","size":15,"font":"mono"}]})"},
  };
  for (const auto& r : rows) {
    if (r.type != type) continue;
    return {.compact = true,
            .glyph = std::string(r.glyph),
            .value = std::string(r.value),
            .icon = r.icon.empty() ? nlohmann::json(nullptr) : nlohmann::json::parse(r.icon)};
  }
  return {};
}

// Gives `t` its compact plate when the table has one and the block set no look of its own.
inline void apply_compact_view(Template& t) {
  if (t.def.view.empty()) t.def.view = compact_view(t.def.type);
}

}  // namespace paperboat::toolkit::continuous
