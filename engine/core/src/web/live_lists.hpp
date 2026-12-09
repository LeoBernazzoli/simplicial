#pragma once

#include <cstddef>
#include <map>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

namespace paperboat::core::web {

using json = nlohmann::json;

// Live variables from clients that are not a flow (Julix), shared with whoever listens. Each connection's list is
// kept apart (every Julix window on the computer connects, a Start page's or a fresh session's with nothing): the
// shared list is them all, a name in a later list over the same name in an earlier one, and a connection's go when
// it closes or sends an empty list (#55, #76). The station keeps one, and so does the page's server (the page
// sees Julix's variables with no station, and hands them to the one it starts). Guarded by its holder's lock.
struct LiveLists {
  std::vector<std::pair<std::string, std::pair<std::string, json>>>
      lists;  // by connection: (label, list), least recently sent first
  std::string label = "julix";
  json merged = json::array();

  /** `connection`'s list is now `variables` (none: it goes), from `from` ("julix"). */
  void set(const std::string& connection, const json& variables, const std::string& from) {
    std::erase_if(lists, [&](const auto& l) { return l.first == connection; });
    if (variables.is_array() && !variables.empty()) lists.push_back({connection, {from, variables}});
    else if (lists.empty()) label = from;
    merge();
  }
  /** `connection` closed: its list goes. Whether it had one. */
  bool drop(const std::string& connection) {
    if (!std::erase_if(lists, [&](const auto& l) { return l.first == connection; })) return false;
    merge();
    return true;
  }
  json message() const { return {{"type", "variables.remote"}, {"source", label}, {"variables", merged}}; }

 private:
  void merge() {
    json out = json::array();
    std::map<std::string, std::size_t> at;
    for (const auto& [connection, list] : lists) {
      label = list.first;
      for (const auto& v : list.second) {
        if (!v.is_object()) continue;
        const std::string name = v.value("name", "");
        if (auto it = at.find(name); it != at.end()) out[it->second] = v;
        else at[name] = out.size(), out.push_back(v);
      }
    }
    merged = std::move(out);
  }
};

}  // namespace paperboat::core::web
