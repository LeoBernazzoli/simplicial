#include "page_server.hpp"

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <map>
#include <mutex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#include "paperboat/toolkit/installer.hpp"
#include "paperboat/toolkit/platform.hpp"
#include "paperboat/core/examples.hpp"
#include "paperboat/core/hubs.hpp"
#include "paperboat/core/process.hpp"
#include "paperboat/core/said.hpp"
#include "paperboat/core/server.hpp"
#include "paperboat/core/station_manager.hpp"
#include "paperboat/core/subsystems.hpp"
#include "paperboat/core/workspace.hpp"

namespace paperboat::core::web {

// The hub `id` as Malachite's `hub list` names it: its folder, or empty.
fs::path hub_root(const std::string& cli, const std::string& id) {
  for (const auto& h : hubs::known(cli)) {
    if (!id.empty() && h.value("id", "") == id) return h.value("path", "");
  }
  return {};
}

// The workspace a route works in: `folder=<absolute path>` (a folder on this computer), else `hub=<id>` (Malachite's);
// empty when neither names one that is there.
fs::path root_of(const std::string& cli, const std::string& uri) {
  const std::string folder = query(uri, "folder");
  if (folder.empty()) return hub_root(cli, query(uri, "hub"));
  const fs::path p = folder;
  std::error_code ec;
  return p.is_absolute() && fs::is_directory(p, ec) ? p : fs::path{};
}

std::mutex workspace_lock;

json current_workspace = nullptr;  // {kind, root, name, hub?} or null: the Start page

// The paperboat CLI (Malachite adds `hub`), or $PAPERBOAT_BIN (the platform's name for it; a stand-in in tests).
std::string paperboat_cli() {
  const char* env = std::getenv("PAPERBOAT_BIN");
  return env && *env ? env : "paperboat";
}

fs::path canonical_or_normal(const fs::path& p) {
  std::error_code ec;
  const fs::path c = fs::weakly_canonical(p, ec);
  return ec ? p.lexically_normal() : c;
}

// The folder or hub this window has open (the page's workspace), as its real path; empty on the Start page.
fs::path opened_root() {
  std::lock_guard lock(workspace_lock);
  const std::string root = current_workspace.is_object() ? current_workspace.value("root", "") : "";
  return root.empty() ? fs::path{} : canonical_or_normal(root);
}

ix::HttpResponsePtr answer(const std::vector<Route>& table, const std::string& path, const ix::HttpRequestPtr& request,
                           const std::string& remote) {
  const auto route = std::find_if(table.begin(), table.end(), [&](const Route& r) {
    return r.match == Match::exact ? path == r.path : path.starts_with(r.path);
  });
  if (route == table.end()) return nullptr;
  Ask ask{path, request, {}, {}};
  if (route->guard != Guard::page) {
    if (!from_here(remote)) return refuse(403, say("simplicial.msg.hubs-here-only"));
    ask.cli = paperboat_cli();
  }
  if (route->guard == Guard::in_root) {
    ask.root = root_of(ask.cli, request->uri);
    std::error_code ec;
    if (ask.root.empty() || !fs::is_directory(ask.root, ec)) return refuse(404, say("simplicial.msg.no-hub-or-folder"));
  }
  return route->answer(ask);
}

}  // namespace paperboat::core::web
