// The transport: one Session per WebSocket connection, and plain HTTP on the same port for
// a web station (the station's own page, GUIDELINES §6.4) and its bridge script. The only
// file that knows sockets.

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <regex>
#include <set>
#include <sstream>
#include <stop_token>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include <ixwebsocket/IXHttpServer.h>
#include <ixwebsocket/IXNetSystem.h>

#include "paperboat/toolkit/installer.hpp"
#include "paperboat/toolkit/platform.hpp"
#include "paperboat/core/examples.hpp"
#include "paperboat/core/hubs.hpp"
#include "paperboat/core/subsystems.hpp"
#include "paperboat/core/process.hpp"
#include "paperboat/core/remote.hpp"
#include "paperboat/core/said.hpp"
#include "paperboat/core/server.hpp"
#include "paperboat/core/station_manager.hpp"
#include "paperboat/core/workspace.hpp"

namespace paperboat::core {

extern const char* const kStationJs;  // web/station.js, embedded at build time

namespace {

namespace fs = std::filesystem;

std::string content_type(const fs::path& file) {
  static const std::map<std::string, std::string> types = {{".html", "text/html; charset=utf-8"},
                                                           {".js", "text/javascript; charset=utf-8"},
                                                           {".mjs", "text/javascript; charset=utf-8"},
                                                           {".css", "text/css; charset=utf-8"},
                                                           {".json", "application/json"},
                                                           {".svg", "image/svg+xml"},
                                                           {".png", "image/png"},
                                                           {".jpg", "image/jpeg"},
                                                           {".jpeg", "image/jpeg"},
                                                           {".gif", "image/gif"},
                                                           {".webp", "image/webp"},
                                                           {".woff2", "font/woff2"},
                                                           {".wasm", "application/wasm"},
                                                           {".txt", "text/plain; charset=utf-8"}};
  auto it = types.find(file.extension().string());
  return it == types.end() ? "application/octet-stream" : it->second;
}

ix::HttpResponsePtr respond(int status, const std::string& type, std::string body);

// A refusal of the catalogue's (web/src/messages.ts): its words as the body, its id in X-Paperboat-Msg, which the
// page reads for the toast's Learn more.
ix::HttpResponsePtr refuse(int status, const Said& said) {
  auto r = respond(status, "text/plain", std::string(said.what()) + "\n");
  r->headers["X-Paperboat-Msg"] = said.id;
  return r;
}

ix::HttpResponsePtr respond(int status, const std::string& type, std::string body) {
  ix::WebSocketHttpHeaders headers;
  headers["Content-Type"] = type;
  headers["Cache-Control"] = "no-cache";
  static const std::map<int, std::string> reasons = {
      {200, "OK"},          {202, "Accepted"},           {400, "Bad Request"}, {403, "Forbidden"},
      {404, "Not Found"},   {405, "Method Not Allowed"}, {409, "Conflict"},    {500, "Internal Server Error"},
      {502, "Bad Gateway"}, {503, "Service Unavailable"}};
  const auto reason = reasons.find(status);
  return std::make_shared<ix::HttpResponse>(status, reason == reasons.end() ? "Error" : reason->second,
                                            ix::HttpErrorCode::Ok, headers, std::move(body));
}

std::string decode(const std::string& uri) {
  std::string out;
  for (std::size_t i = 0; i < uri.size(); ++i) {
    if (uri[i] == '%' && i + 2 < uri.size() && std::isxdigit(static_cast<unsigned char>(uri[i + 1])) &&
        std::isxdigit(static_cast<unsigned char>(uri[i + 2]))) {
      out += static_cast<char>(std::stoi(uri.substr(i + 1, 2), nullptr, 16));
      i += 2;
    } else {
      out += uri[i];
    }
  }
  return out;
}

// GET /paperboat/station.js: the bridge. GET /<page's folder>/…: a file of the web station,
// only from inside that folder. Everything else is 404: the engine is not a file server.
ix::HttpResponsePtr http(const PageInfo& station, const ix::HttpRequestPtr& request) {
  const std::string path = decode(request->uri.substr(0, request->uri.find('?')));
  if (path == "/paperboat/station.js") return respond(200, "text/javascript; charset=utf-8", kStationJs);
  if (station.station_page.empty() || path.size() < 2) return refuse(404, say("simplicial.msg.not-found"));
  std::error_code ec;
  const fs::path root = fs::weakly_canonical(station.dir / fs::path(station.station_page).parent_path(), ec);
  const fs::path file = fs::weakly_canonical(station.dir / path.substr(1), ec);
  const auto inside = file.lexically_relative(root);
  if (ec || inside.empty() || *inside.begin() == ".." || !fs::is_regular_file(file))
    return refuse(404, say("simplicial.msg.not-found"));
  std::ifstream in(file, std::ios::binary);
  std::stringstream body;
  body << in.rdbuf();
  return respond(200, content_type(file), body.str());
}

// An exception that leaves an IXWebSocket callback ends the process (its threads catch nothing): a request
// the server can't handle is refused, and a message it can't take is dropped.
template <class F>
auto guarded_http(F f) {
  return [f = std::move(f)](const ix::HttpRequestPtr& request, const std::shared_ptr<ix::ConnectionState>& conn) {
    // who answers (server_id): a page that names another server was opened from one that stopped, and this one
    // takes nothing from it (simplicial#395)
    const auto asked = request->headers.find(kServerHeader);
    ix::HttpResponsePtr response;
    if (asked != request->headers.end() && !asked->second.empty() && asked->second != server_id()) {
      response = refuse(409, say("simplicial.msg.another-server"));
    } else {
      try {
        response = f(request, conn);
      } catch (const std::exception& err) {
        response = refuse(400, say("simplicial.msg.bad-request", {{"why", err.what()}}));
      }
    }
    if (response) response->headers[kServerHeader] = server_id();
    return response;
  };
}
template <class F>
auto guarded_ws(F f) {
  return [f = std::move(f)](std::shared_ptr<ix::ConnectionState> conn, ix::WebSocket& ws,
                            const ix::WebSocketMessagePtr& msg) {
    try {
      f(std::move(conn), ws, msg);
    } catch (const std::exception& err) {
      std::cerr << "dropped a message: " << err.what() << std::endl;
    }
  };
}

// One query parameter, decoded (`?hub=…&path=…`); "" when it isn't there.
std::string query(const std::string& uri, const std::string& name) {
  const auto q = uri.find('?');
  if (q == std::string::npos) return "";
  std::stringstream in(uri.substr(q + 1));
  for (std::string pair; std::getline(in, pair, '&');) {
    if (!pair.starts_with(name + "=")) continue;
    std::string v = pair.substr(name.size() + 1);
    std::replace(v.begin(), v.end(), '+', ' ');  // the page's URLSearchParams: a space is '+', a '+' is %2B
    return decode(v);
  }
  return "";
}

bool from_here(const std::string& remote) {
  return remote == "127.0.0.1" || remote == "::1" || remote == "::ffff:127.0.0.1";
}

// This computer's name in a Host header or an Origin's host: localhost, 127.0.0.1 or [::1], with any port or none.
bool local_name(std::string_view host) {
  bool known = false;
  for (const std::string_view name : {"localhost", "127.0.0.1", "[::1]"})
    if (host.starts_with(name)) {
      host.remove_prefix(name.size());
      known = true;
      break;
    }
  return known && (host.empty() || (host.size() > 1 && host.front() == ':' &&
                                    host.find_first_not_of("0123456789", 1) == std::string_view::npos));
}

// Asked by its name on this computer: not by another site's name that its DNS rebinds to 127.0.0.1, which a
// browser takes for that site's own origin and lets it read and send anything (#136).
bool local_host(const ix::WebSocketHttpHeaders& headers) {
  const auto host = headers.find("Host");
  return host != headers.end() && local_name(host->second);
}

// A WebSocket a page on this computer opens, or a program: Julix and the SDKs send no Origin, IXWebSocket sends
// its own address (ws://127.0.0.1:<port>). Never another site's page, which a browser lets open ws://localhost as
// freely as its own (#173).
bool local_origin(const ix::WebSocketHttpHeaders& headers) {
  const auto origin = headers.find("Origin");
  if (origin == headers.end()) return true;
  std::string_view o = origin->second;
  for (const std::string_view scheme : {"http://", "ws://"})
    if (o.starts_with(scheme)) return local_name(o.substr(scheme.size()));
  return false;
}

// The one check every request and WebSocket of both servers passes first: asked by this computer's name, and
// not from another site's page (#136, #173, #175). A server here is for this computer only: a station listens on
// 127.0.0.1, the page server there by default.
bool this_computer(const ix::WebSocketHttpHeaders& headers) { return local_host(headers) && local_origin(headers); }
bool from_page(const ix::HttpRequestPtr& request) {
  return request->headers.find("X-Paperboat-Page") != request->headers.end();
}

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

// Where the page server writes the log of a station it started (`station/start`), by its port.
fs::path start_log(int port) {
  return platform::runtime_dir() / ("simplicial-station-" + std::to_string(port) + ".log");
}

// A flow's station (plans/2026-11-26_12-55_psf_pst_rework.md), for this computer only:
// GET /__paperboat/station/find?hub=&path=<psf> (or &name=&version=): where it is (hubs::find);
// POST /__paperboat/station/start?hub=&path=<pst or station folder> (or ?name=&version=, an installed one), from
// the page: `paperboat start` it on a free port, in the background, and answer {port, url} (the page then waits on
// /__paperboat/status); GET /__paperboat/station/log?port=: what a start the page asked for wrote.
ix::HttpResponsePtr station_route(const std::string& path, const ix::HttpRequestPtr& request, const std::string& cli) {
  const std::string id = query(request->uri, "hub"), rel = query(request->uri, "path");
  const std::string name = query(request->uri, "name"), version = query(request->uri, "version");
  std::error_code ec;
  const fs::path root = root_of(cli, request->uri);
  if ((!id.empty() || !query(request->uri, "folder").empty()) && (root.empty() || !fs::is_directory(root, ec)))
    return refuse(404, say("simplicial.msg.no-hub-or-folder"));
  if (path == "/__paperboat/station/find") {
    if (rel.empty() && name.empty())
      return refuse(400, say("simplicial.msg.request", {{"why", "a flow's path or a station's name"}}));
    return respond(200, "application/json", hubs::find(root, rel, name, version, hubs::elsewhere()).dump());
  }
  if (path == "/__paperboat/station/log") {
    const std::string port = query(request->uri, "port");
    if (port.empty() || port.find_first_not_of("0123456789") != std::string::npos || port.size() > 5)
      return refuse(400, say("simplicial.msg.request", {{"why", "a port"}}));
    std::ifstream in(start_log(std::stoi(port)), std::ios::binary);
    std::stringstream body;
    body << in.rdbuf();
    return respond(200, "text/plain; charset=utf-8", body.str());
  }
  // POST /__paperboat/station/install?port=: the start on that port failed for optional toolkits it needs (its
  // status' `missing`): install them as `simplicial toolkit install` does (each brings what it requires), then start
  // the station again on that port. Answered at once (202), as /start is (#136): the install (a clone and a build,
  // minutes on a slow machine) goes on in the background, and its start record says how it goes: state
  // `installing`, the toolkit at hand as its stage, a failure kept with its message. The page waits on
  // /__paperboat/status as for any start, and Show log reads the start's log, which gets the install's lines.
  if (path == "/__paperboat/station/install") {
    if (request->method != "POST" || !from_page(request))
      return refuse(405, say("simplicial.msg.post-from-page", {{"what", " installs a toolkit"}}));
    const std::string port = query(request->uri, "port");
    if (port.empty() || port.find_first_not_of("0123456789") != std::string::npos || port.size() > 5)
      return refuse(400, say("simplicial.msg.request", {{"why", "a port"}}));
    // one install at a time: two windows waiting on the same station would clone into the same stage folder; the
    // second then finds the install the first one began in place of the failure, and nothing to install
    static std::mutex taking;
    static std::atomic<bool> busy = false;
    const std::lock_guard one(taking);
    if (busy) return refuse(409, say("simplicial.msg.install-busy"));
    std::optional<StartingStation> failed;
    for (const auto& b : StationManager::list_starting_stations())
      if (b.port == std::stoi(port)) failed = b;  // the latest on the port
    if (!failed || failed->state != "failed" || failed->missing.empty())
      return refuse(404, say("simplicial.msg.no-missing-toolkit"));
    // the failure is answered: an install of this server's in its place (alive while this server is), now, so
    // nothing reads the failure in between
    StartingStation installing = *failed;
    installing.pid = platform::current_pid();
    installing.state = "installing";
    installing.stage = "installing " + failed->missing.front();
    installing.error.clear();
    installing.started_at_ms = 0;  // a new start on the port: the failure goes
    StationManager::write_start_record(installing);
    busy = true;
    std::thread([installing, was = failed->pid, port = std::stoi(port)]() mutable {
      // what it does goes to the start's log, which the wait screen's Show log reads; one an earlier install brought
      // with it (control brings optimization) is skipped, not built again
      std::ofstream log(start_log(port), std::ios::app);
      const auto line = [&](std::string_view level, std::string_view text) {
        log << "[" << level << "] " << text << std::endl;
      };
      const auto fail = [&](const std::string& why) {
        line("error", why);
        StationManager::remove_start_record(installing.pid);
        installing.pid =
            was;  // a failure needs no live process; the record of this server's pid is for its next install
        installing.state = "failed";
        installing.error = why;
        installing.missing.clear();  // installed or not, Install again would do the same: Show log says why
        StationManager::write_start_record(installing);
        busy = false;
      };
      // nothing it throws may leave the thread: that ends the page server (a toolkits.toml it can't read, say)
      try {
        for (const auto& toolkit_name : installing.missing) {
          const auto all = toolkit::list_toolkits(toolkit::find_repo_root());
          if (std::ranges::any_of(
                  all, [&](const toolkit::ToolkitEntry& t) { return t.name == toolkit_name && t.installed; }))
            continue;
          installing.stage = "installing " + toolkit_name;
          StationManager::write_start_record(installing);
          if (const auto r = toolkit::install_toolkit(toolkit_name, {}, {}, {}, line); !r.ok)
            return fail(toolkit_name + ": " + r.message);
        }
        const int pid = ProcessRunner::run_detached(
            {platform::exe_path().string(), "start", installing.dir.string(), "--port", std::to_string(port)}, {}, {},
            start_log(port));
        if (pid <= 0) return fail("can't start " + installing.name);
        StationManager::remove_start_record(installing.pid);  // the new start writes its own
        busy = false;
      } catch (const std::exception& err) {
        fail(std::string("the install stopped: ") + err.what());
      }
    }).detach();
    return respond(202, "application/json", json{{"port", std::stoi(port)}}.dump());
  }
  if (path != "/__paperboat/station/start") return refuse(404, say("simplicial.msg.not-found"));
  if (request->method != "POST" || !from_page(request))
    return refuse(405, say("simplicial.msg.post-from-page", {{"what", " starts a station"}}));
  fs::path target;
  if (!root.empty()) {
    const auto at = hubs::inside(root, rel);
    if (!at ||
        !(at->extension() == ".pst" ? fs::is_regular_file(*at, ec) : fs::is_regular_file(*at / "station.toml", ec)))
      return refuse(400, say("simplicial.msg.not-a-station"));
    target = *at;
    if (target.extension() == ".pst") workspace::remember("file", target, id);
  } else {
    const json f = hubs::find({}, "", name, version, hubs::elsewhere());
    if (!f.contains("found") || f["found"]["where"] != "installed")
      return refuse(404, say("simplicial.msg.no-installed-station", {{"name", name}}));
    target = f["found"].value("path", "");
  }
  const int port = StationManager::find_free_port(51301, 51399);
  if (port <= 0) return refuse(503, say("simplicial.msg.no-station-port"));
  const int pid = ProcessRunner::run_detached(
      {platform::exe_path().string(), "start", target.string(), "--port", std::to_string(port)}, {}, {},
      start_log(port));
  if (pid <= 0) return refuse(500, say("simplicial.msg.cant-start", {{"name", target.filename().string()}}));
  return respond(200, "application/json",
                 json{{"port", port}, {"url", "ws://localhost:" + std::to_string(port)}}.dump());
}

// What the page works in, switched at runtime (one per page server; plans/2026-11-26_11-05_one_file_workflow.md).
std::mutex workspace_lock;
json current_workspace = nullptr;  // {kind, root, name, hub?} or null: the Start page

// The paperboat CLI (Malachite adds `hub`), or $PAPERBOAT_BIN (the platform's name for it; a stand-in in tests).
std::string paperboat_cli() {
  const char* env = std::getenv("PAPERBOAT_BIN");
  return env && *env ? env : "paperboat";
}

// What a .pss needs (paperboat#259, P7, #282), for the kit's NeedsNotice: POST /__paperboat/package/check with the needs
// as its body (`paperboat package check --needs <json> --json`, a row per need: the CLI holds the one version rule), and
// POST /__paperboat/package/install?package=&version= (`paperboat package install <package>@<version>`, from the page
// only; PAPERBOAT_FROM, which bin/simplicial sets, tells the bell and the other apps it came from Simplicial). A refusal
// is the CLI's own words.
//
// An install goes on in the background, as a station's start does (review of #323): a build can take minutes, and a
// request held that long would hold one of the server's few threads. POST answers 202 {id} at once (the same id while
// that package@version is still being installed: one CLI, not two); GET /__paperboat/package/install?id= says how it
// goes, {state: working|done|failed, line (the CLI's latest), error (its words, when it failed)}, and the page waits on
// it. The last 32 are kept; one stops after 30 minutes, as before.
struct PackageJob {
  std::string package, version, state = "working", line, error;
  int installed = -1;  // how many add-ons it put in, from its --json answer (a made package's install); -1: not said
};
std::mutex package_jobs_lock;
std::map<int, PackageJob> package_jobs;
int package_jobs_next = 1;

// The folders this server's `package make` wrote (simplicial#343): Install it for me now and Save as .pbpkg… take only
// these, so the page installs or packs nothing but what it just made from its own files. Kept by their canonical path,
// so the same folder named another way (a symlink, `..`) still counts.
std::mutex made_folders_lock;
std::set<fs::path> made_folders;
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

json job_json(const PackageJob& j) {
  json out = {{"package", j.package}, {"version", j.version}, {"state", j.state}, {"line", j.line}, {"error", j.error}};
  if (j.installed >= 0)
    out["installed"] = j.installed;  // for the made toast: what it put in, never the dry run's count
  return out;
}

// The CLI's --json answer at the end of its stdout, on one line or pretty-printed over many (its first line at the margin,
// { or [). Discarded when there is none.
json json_at_end(const std::vector<std::string>& lines) {
  for (std::size_t i = lines.size(); i-- > 0;) {
    if (lines[i].empty() || (lines[i][0] != '{' && lines[i][0] != '[')) continue;
    std::string text;
    for (std::size_t k = i; k < lines.size(); ++k) text += lines[k] + "\n";
    if (json j = json::parse(text, nullptr, false); !j.is_discarded()) return j;
  }
  return json(json::value_t::discarded);
}

// One install in the background: `name`@`version` from where packages are found, or a made package's folder (`name`
// the folder, no version: `package install --from <folder>`, with `--hub` when it was made in the hub).
int start_package_install(const std::string& cli, const std::string& name, const std::string& version,
                          const std::string& hub = "") {
  std::vector<std::string> argv = {cli, "package", "install"};
  if (version.empty()) argv.insert(argv.end(), {"--from", name});
  else argv.push_back(name + "@" + version);
  if (!hub.empty()) argv.insert(argv.end(), {"--hub", hub});
  if (version.empty()) argv.push_back("--json");  // a made package's: its answer says what it put in
  std::lock_guard lock(package_jobs_lock);
  for (const auto& [id, j] : package_jobs)
    if (j.package == name && j.version == version && j.state == "working") return id;
  const int id = package_jobs_next++;
  package_jobs[id] = PackageJob{name, version, "working", "", ""};
  while (package_jobs.size() > 32) package_jobs.erase(package_jobs.begin());
  std::thread([argv, id]() {
    const std::string& program = argv.front();
    const auto set = [&](auto&& change) {
      std::lock_guard l(package_jobs_lock);
      if (const auto it = package_jobs.find(id); it != package_jobs.end()) change(it->second);
    };
    std::string said;  // its stderr: a refusal's words
    std::vector<std::string> out;  // its stdout: with --json, its answer at the end
    // nothing it throws may leave the thread: that ends the page server
    try {
      std::stop_source stop;
      std::jthread watch([&stop](std::stop_token done) {  // the 30 minutes run_sync gave it
        std::mutex m;
        std::condition_variable_any cv;
        std::unique_lock l(m);
        if (!cv.wait_for(l, done, std::chrono::minutes(30), [] { return false; }) && !done.stop_requested())
          stop.request_stop();
      });
      const int code = ProcessRunner::run_stream(
          argv, {}, {},
          [&](std::string_view stream, std::string_view text) {
            std::string t(text);
            while (!t.empty() && (t.back() == '\r' || t.back() == '\n' || t.back() == ' ')) t.pop_back();
            if (t.empty()) return;
            if (stream == "stderr" && said.size() < 16384) said += t + "\n";
            if (stream == "stdout" && out.size() < 4096)
              for (std::size_t at = 0, nl; at <= t.size(); at = nl + 1) {  // a chunk may hold several lines
                nl = t.find('\n', at);
                if (nl == std::string::npos) nl = t.size();
                out.push_back(t.substr(at, nl - at));
              }
            // its --json answer is read whole at the end, never shown as its latest line
            if (stream == "stdout" &&
                (t.front() == '{' || t.front() == '}' || t.front() == '[' || t.front() == ']' || t.front() == ' '))
              return;
            set([&](PackageJob& j) { j.line = t; });
          },
          stop.get_token(), /*background=*/true);
      const bool late = stop.stop_requested();
      watch.request_stop();
      const json answer = json_at_end(out);
      set([&](PackageJob& j) {
        if (answer.is_object() && answer.contains("installed") && answer["installed"].is_array())
          j.installed = static_cast<int>(answer["installed"].size());
        if (code == 0 && !late) return void(j.state = "done");
        j.state = "failed";
        j.error = late           ? "paperboat package install: no answer in 30 minutes"
                  : said.empty() ? "can't run " + program
                                 : said;
      });
    } catch (const std::exception& e) {
      set([&](PackageJob& j) { j.state = "failed", j.error = std::string("the install stopped: ") + e.what(); });
    }
  }).detach();
  return id;
}

ix::HttpResponsePtr package_route(const std::string& path, const ix::HttpRequestPtr& request, const std::string& cli) {
  if (path == "/__paperboat/package/install" && request->method == "GET") {
    const std::string id = query(request->uri, "id");
    if (id.empty() || id.size() > 9 || id.find_first_not_of("0123456789") != std::string::npos)
      return refuse(400, say("simplicial.msg.request", {{"why", "which install? ?id="}}));
    std::lock_guard lock(package_jobs_lock);
    const auto it = package_jobs.find(std::stoi(id));
    if (it == package_jobs.end()) return refuse(404, say("simplicial.msg.request", {{"why", "no such install"}}));
    return respond(200, "application/json", job_json(it->second).dump());
  }
  if (request->method != "POST" || !from_page(request))
    return refuse(405, say("simplicial.msg.post-from-page", {{"what", ""}}));
  std::error_code ec;
  const auto workspace = [] {  // the folder or hub the page works in: {root, hub (its folder when it is a hub's)}
    std::lock_guard lock(workspace_lock);
    const json w = current_workspace;
    const std::string root = w.is_object() ? w.value("root", "") : "";
    return std::pair{fs::path(root), w.is_object() && w.value("kind", "") == "hub" ? root : std::string()};
  };
  // a made package's folder, or where a .pbpkg goes: typed by the user (~ is home), never an option
  const auto folder = [](const std::string& typed) -> std::optional<fs::path> {
    if (typed.empty() || typed.front() == '-' || typed.size() > 4096) return std::nullopt;
    const fs::path p = workspace::typed(typed);
    return p.is_absolute() ? std::optional(p.lexically_normal()) : std::nullopt;
  };
  // a folder this server's make wrote, still a package's: its canonical path, which the CLI is given; else none
  const auto made = [&](const std::optional<fs::path>& p) -> std::optional<fs::path> {
    if (!p) return std::nullopt;
    const fs::path key = canonical_or_normal(*p);
    std::lock_guard lock(made_folders_lock);
    return made_folders.contains(key) && fs::is_regular_file(key / "paperboat-package.toml", ec) ? std::optional(key)
                                                                                                 : std::nullopt;
  };
  const auto cli_said = [&](const ProcessResult& r) {
    return refuse(502, say("simplicial.msg.paperboat-said",
                           {{"why", r.stderr_text.empty() ? "can't run " + cli : r.stderr_text}}));
  };
  if (path == "/__paperboat/package/make") {
    // {name, files: [paths in the folder or hub], dry?, to? (the folder it goes in; none in a hub: its packages/), license?}
    // A dry run also says `installed`: the package named so that you have already (`package list`'s row), or null.
    const json b = json::parse(request->body, nullptr, false);
    if (!b.is_object()) return refuse(400, say("simplicial.msg.request", {{"why", "a JSON object"}}));
    const std::string name = b.value("name", ""), license = b.value("license", ""), to = b.value("to", "");
    const bool dry = b.value("dry", false);
    static const std::regex kName("[a-z0-9][a-z0-9-]{0,63}"), kLicense("[A-Za-z0-9(][A-Za-z0-9.+() -]{0,127}");
    if (!std::regex_match(name, kName)) return refuse(400, say("simplicial.msg.package-name"));
    if (!license.empty() && !std::regex_match(license, kLicense)) return refuse(400, say("simplicial.msg.licence"));
    const auto [root, hub] = workspace();
    const json files = b.value("files", json::array());
    if (root.empty() || !files.is_array() || files.empty() || files.size() > 500)
      return refuse(400, say("simplicial.msg.request", {{"why", "which files of the folder?"}}));
    std::vector<std::string> argv = {cli, "package", "make", name};
    for (const auto& f : files) {
      const auto at = f.is_string() ? hubs::inside(root, f.get<std::string>()) : std::nullopt;
      if (!at || !fs::is_regular_file(*at, ec))
        return refuse(400,
                      say("simplicial.msg.not-in-folder", {{"path", f.is_string() ? f.get<std::string>() : f.dump()}}));
      argv.push_back(at->string());
    }
    if (dry) argv.push_back("--dry-run");
    if (!to.empty()) {
      const auto out = folder(to);
      if (!out) return refuse(400, say("simplicial.msg.request", {{"why", "where: a folder's full path"}}));
      argv.insert(argv.end(), {"--to", out->string()});
    } else if (!hub.empty()) {
      argv.insert(argv.end(), {"--hub", hub});
    } else if (!dry) {
      return refuse(400, say("simplicial.msg.request", {{"why", "where: the folder to make it in"}}));
    }
    if (!dry && !license.empty()) argv.insert(argv.end(), {"--license", license});
    argv.push_back("--json");
    const auto r = ProcessRunner::run_sync(argv, {}, {}, std::chrono::seconds(60));
    json out = r.ok() ? json::parse(r.stdout_text, nullptr, false) : json();
    if (!out.is_object()) return cli_said(r);
    if (!dry && out.contains("folder") && out["folder"].is_string()) {
      std::lock_guard lock(made_folders_lock);
      made_folders.insert(canonical_or_normal(out["folder"].get<std::string>()));
    }
    if (dry && !out.contains(
                   "installed")) {  // the name taken: the package of that name you have (`package list`'s row), for a
      // warning, never a refusal; the CLI says it itself since paperboat#375
      const auto have = ProcessRunner::run_sync({cli, "package", "list", "--json"}, {}, {}, std::chrono::seconds(20));
      const json rows = have.ok() ? json::parse(have.stdout_text, nullptr, false) : json();
      out["installed"] = nullptr;
      for (const auto& row : rows.is_array() ? rows : json::array())
        if (row.is_object() && row.value("name", "") == name) out["installed"] = row;
    }
    return respond(200, "application/json", out.dump());
  }
  if (path == "/__paperboat/package/pack") {  // Save as .pbpkg…: {folder (the made package), to}
    const json b = json::parse(request->body, nullptr, false);
    const auto from = made(b.is_object() ? folder(b.value("folder", "")) : std::nullopt),
               to = b.is_object() ? folder(b.value("to", "")) : std::nullopt;
    if (!from || !to)
      return refuse(400, say("simplicial.msg.request", {{"why", "which package made here, and where to?"}}));
    const auto r = ProcessRunner::run_sync({cli, "package", "pack", from->string(), "--to", to->string()}, {}, {},
                                           std::chrono::seconds(120));
    return r.ok() ? respond(200, "text/plain", r.stdout_text) : cli_said(r);
  }
  if (path == "/__paperboat/package/install" &&
      !query(request->uri, "from").empty()) {  // a package just made: from its folder
    const auto from = made(folder(query(request->uri, "from")));
    if (!from) return refuse(400, say("simplicial.msg.not-made-here"));
    const auto [root, hub] = workspace();
    const bool in_hub =
        !hub.empty() && from->string().starts_with((canonical_or_normal(hub) / "packages").string() + "/");
    return respond(202, "application/json",
                   json{{"id", start_package_install(cli, from->string(), "", in_hub ? hub : "")}}.dump());
  }
  if (path == "/__paperboat/package/plan") {  // the offer to install an example's package: what it adds (paperboat#296)
    const json r = hubs::package_plan(cli, query(request->uri, "package"));
    return r.contains("error")
               ? refuse(502, say("simplicial.msg.paperboat-said", {{"why", r["error"].get<std::string>()}}))
               : respond(200, "application/json", r.dump());
  }
  if (path == "/__paperboat/package/check") {
    const json needs = json::parse(request->body, nullptr, false);
    if (!needs.is_array()) return refuse(400, say("simplicial.msg.request", {{"why", "the needs: a JSON array"}}));
    const auto r = ProcessRunner::run_sync({cli, "package", "check", "--needs", needs.dump(), "--json"}, {}, {},
                                           std::chrono::seconds(60));
    const json rows = r.ok() ? json::parse(r.stdout_text, nullptr, false) : json();
    if (rows.is_array()) return respond(200, "application/json", rows.dump());
    return refuse(502, say("simplicial.msg.paperboat-said",
                           {{"why", r.stderr_text.empty() ? "can't run " + cli : r.stderr_text}}));
  }
  const std::string name = query(request->uri, "package"), version = query(request->uri, "version");
  const auto word = [](const std::string& w, const char* also) {
    return !w.empty() && w.front() != '-' && std::all_of(w.begin(), w.end(), [&](char c) {
      return std::isalnum(static_cast<unsigned char>(c)) || std::strchr(also, c);
    });
  };
  if (!word(name, "-_") || !word(version, ".-+"))
    return refuse(400, say("simplicial.msg.request", {{"why", "which package, at which version?"}}));
  return respond(202, "application/json", json{{"id", start_package_install(cli, name, version)}}.dump());
}

// GET /__paperboat/workspace: {workspace, home}. POST (from the page) {folder: path} | {hub: id} | {file: path} | {}:
// work in that folder (or the hub whose folder holds it), that hub, the folder or hub of that file ({workspace,
// path}: the file's path in it), or nothing (Close folder, Close hub). The store every app shares:
// GET /__paperboat/recent and /__paperboat/settings; POST {clear: true} and {theme} (from the page).
ix::HttpResponsePtr workspace_route(const std::string& path, const ix::HttpRequestPtr& request,
                                    const std::string& cli) {
  const bool post = request->method == "POST";
  if (post && !from_page(request)) return refuse(405, say("simplicial.msg.post-from-page", {{"what", ""}}));
  const json body = post ? json::parse(request->body, nullptr, /*allow_exceptions=*/false) : json::object();
  if (post && !body.is_object()) return refuse(400, say("simplicial.msg.request", {{"why", "a JSON object"}}));
  if (path == "/__paperboat/recent") {
    if (post && body.value("clear", false)) workspace::forget();
    return respond(200, "application/json", workspace::recent().dump());
  }
  if (path == "/__paperboat/settings") {
    if (post) {  // a patch: `paperboat settings set` writes it, under the lock every app's writes share
      // on its stdin, piped: a patch of any size (an argument stops at 128 KiB, 32 K on Windows), no file of its own
      const auto r =
          ProcessRunner::run_sync({cli, "settings", "set", "--json"}, {}, {}, std::chrono::seconds(10), body.dump());
      if (r.timed_out) return refuse(504, say("simplicial.msg.settings-locked"));
      if (!r.ok()) {
        const json said = json::parse(r.stdout_text, nullptr, false);
        return refuse(502, say("simplicial.msg.paperboat-said",
                               {{"why", said.is_object() && said.contains("error") ? said["error"].get<std::string>()
                                        : r.stderr_text.empty()                    ? "can't run " + cli
                                                                                   : r.stderr_text}}));
      }
      return respond(200, "application/json", workspace::settings(cli).dump());
    }
    // ?after=<rev>: the page's live settings. Held while the file is the one it has (its rev, then its content: a hand
    // edit keeps the rev; read again only when its time or size moves), 25 s at most; then the file as it is
    std::string stamp = workspace::settings_stamp();
    json now = workspace::settings(cli);
    const std::string after = query(request->uri, "after");
    if (!after.empty() && std::to_string(now.value("rev", 0)) == after)
      for (int i = 0; i < 100; ++i) {
        std::this_thread::sleep_for(std::chrono::milliseconds(250));
        if (const std::string s = workspace::settings_stamp(); s != stamp) {
          stamp = s;
          if (const json next = workspace::settings(cli); next != now) {
            now = next;
            break;
          }
        }
      }
    return respond(200, "application/json", now.dump());
  }
  std::lock_guard lock(workspace_lock);
  json out = {{"home", workspace::typed("~").string()}};
  if (post) {
    std::error_code ec;
    if (body.contains("hub")) {
      const std::string id = body.value("hub", "");
      json h;
      for (const auto& k : hubs::known(cli)) {
        if (k.value("id", "") == id) h = k;
      }
      const fs::path root = h.is_object() ? fs::path(h.value("path", "")) : fs::path{};
      if (root.empty() || !fs::is_directory(root, ec)) return refuse(404, say("simplicial.msg.hub-gone"));
      current_workspace = {
          {"kind", "hub"}, {"root", root.string()}, {"name", h.value("name", root.filename().string())}, {"hub", id}};
    } else if (body.contains("folder") || body.contains("file")) {
      const bool file = body.contains("file");
      const fs::path at = workspace::typed(body.value(file ? "file" : "folder", ""));
      const fs::path dir = file ? at.parent_path() : at;
      if (at.empty() || !fs::is_directory(dir, ec)) return refuse(404, say("simplicial.msg.no-folder"));
      current_workspace = workspace::place_of(dir, hubs::known(cli));
      if (file)
        out["path"] = fs::weakly_canonical(at, ec)
                          .lexically_relative(current_workspace["root"].get<std::string>())
                          .generic_string();
    } else {
      current_workspace = nullptr;
    }
    if (current_workspace.is_object())
      workspace::remember(current_workspace["kind"], current_workspace["root"].get<std::string>(),
                          current_workspace.value("hub", ""));
  }
  out["workspace"] = current_workspace;
  return respond(200, "application/json", out.dump());
}

// The hubs for the page's File › Open and Save as (paperboat#16): GET /__paperboat/hubs, a hub's files
// (GET /__paperboat/hub/files?hub=<id>, with their stations: hubs::entries), and one .psf in it (GET to read, POST
// to write: /__paperboat/hub/file?hub=<id>&path=<in the hub>). Only for this computer, and a write only from the
// page itself (its own header, which a cross-site form can't send). Nothing when `path` isn't a hub or station route.
// Ctrl+K's Open example: <name> (paperboat#72): GET /__paperboat/examples (`paperboat example list --app simplicial`,
// [] without the CLI) and POST /__paperboat/example/open?id=<id>[&to=<folder>] (`paperboat example open <id> --to`:
// in place, a new window; `to`, the page's folder, is where the example's banner copies it), and the banner's
// POST /__paperboat/example/copy?id=<id>&to=<folder> (`paperboat example copy <id> --to <folder> --open`, paperboat#75).
// An example of a package you don't have (paperboat#296): the list has it too (`--index`), open answers 409 with
// {error, install}, and POST /__paperboat/package/plan?package=<name> says what installing it would add.
// Screenshot and annotate's Save (the kit's, Alt S): screenshots/<name>.webp, .png or .scene.toml in the hub or
// folder this window has open, and bytes that are that kind of file, at most kShotMax. The route writes them as it writes a flow, but never
// through a link (screenshots/x.png -> ../flow.psf would put an image over a flow).
constexpr std::size_t kShotMax = std::size_t{32} << 20;  // a 4K window as PNG is well under it
static bool screenshot_file(const std::string& rel, const std::string& body) {
  constexpr std::string_view dir = "screenshots/";
  if (!rel.starts_with(dir)) return false;
  const std::string name = rel.substr(dir.size());
  if (name.empty() || name.starts_with(".") || name.find_first_of("/\\") != std::string::npos) return false;
  if (name.ends_with(".png")) return body.starts_with(std::string_view("\x89PNG\r\n\x1a\n", 8));
  if (name.ends_with(".webp")) return body.size() >= 12 && body.starts_with("RIFF") && body.compare(8, 4, "WEBP") == 0;
  return name.ends_with(".scene.toml") && body.find('\0') == std::string::npos;
}

ix::HttpResponsePtr hub_route(const std::string& path, const ix::HttpRequestPtr& request, const std::string& remote) {
  const bool station = path.starts_with("/__paperboat/station/");
  const bool store =
      path == "/__paperboat/workspace" || path == "/__paperboat/recent" || path == "/__paperboat/settings";
  const bool launcher = path == "/__paperboat/launcher";
  const bool example =
      path == "/__paperboat/examples" || path == "/__paperboat/example/open" || path == "/__paperboat/example/copy";
  const bool package = path.starts_with("/__paperboat/package/");
  const bool shelf = path == "/__paperboat/subsystems";
  if (!path.starts_with("/__paperboat/hub") && !station && !store && !launcher && !example && !package && !shelf)
    return nullptr;
  if (!from_here(remote)) return refuse(403, say("simplicial.msg.hubs-here-only"));
  const std::string cli = paperboat_cli();
  if (launcher) {  // Run › Manage runtimes…: the Launcher on its Runtimes page (paperboat#69); ?page=packages: Find in Packages…
    if (request->method != "POST" || !from_page(request))
      return refuse(405, say("simplicial.msg.post-from-page", {{"what", ""}}));
    const std::string on =
        query(request->uri, "page") == "packages" ? "toolkits" : "runtimes";  // the Launcher's Packages page
    const auto r = ProcessRunner::run_sync({cli, "launcher", "--page", on}, {}, {}, std::chrono::seconds(10));
    return r.ok() ? respond(200, "application/json", "{}")
                  : refuse(502, say("simplicial.msg.paperboat-said",
                                    {{"why", r.stderr_text.empty() ? "can't run " + cli : r.stderr_text}}));
  }
  if (path == "/__paperboat/examples") return respond(200, "application/json", hubs::examples(cli).dump());
  if (path == "/__paperboat/example/open" || path == "/__paperboat/example/copy") {
    if (request->method != "POST" || !from_page(request))
      return refuse(405, say("simplicial.msg.post-from-page", {{"what", ""}}));
    const std::string id = query(request->uri, "id"), to = query(request->uri, "to");
    const json r = path.ends_with("/open") ? hubs::open_example(cli, id, to) : hubs::copy_example(cli, id, to);
    if (r.contains("install"))
      return respond(409, "application/json", r.dump());  // a package you don't have: the page offers it
    return r.contains("error")
               ? refuse(502, say("simplicial.msg.paperboat-said", {{"why", r["error"].get<std::string>()}}))
               : respond(200, "application/json", r.dump());
  }
  if (station) return station_route(path, request, cli);
  if (package) return package_route(path, request, cli);
  // the block library's Subsystems shelf: the .pss files packages installed (subsystems.hpp), each with what it holds
  if (shelf) return respond(200, "application/json", subsystems::shelf().dump());
  if (store) return workspace_route(path, request, cli);
  if (path == "/__paperboat/hubs") return respond(200, "application/json", hubs::list(cli).dump());
  // the hub's other apps (paperboat-ui#129): the installed ones and the types each opens (`app list`, apps.toml
  // `opens`), and what runs now (`session list`, Switch app…); [] without the CLI
  if (path == "/__paperboat/hub/apps" || path == "/__paperboat/hub/sessions") {
    const auto r = ProcessRunner::run_sync({cli, path.ends_with("/apps") ? "app" : "session", "list", "--json"}, {}, {},
                                           std::chrono::seconds(10));
    const json list = r.ok() ? json::parse(r.stdout_text, nullptr, false) : json::array();
    return respond(200, "application/json", list.is_array() ? list.dump() : "[]");
  }
  const fs::path root = root_of(cli, request->uri);
  std::error_code ec;
  if (root.empty() || !fs::is_directory(root, ec)) return refuse(404, say("simplicial.msg.no-hub-or-folder"));
  if (path == "/__paperboat/hub/files")
    return respond(200, "application/json", hubs::entries(root, hubs::elsewhere()).dump());
  // another app's page on this hub or folder: `paperboat app open <app> <root> --no-open`'s url, ending in "/"; the
  // CLI's refusal as a 502 (else null). Never a window the CLI opens: the page morphs or opens one as the setting says
  // (the kit's openInApp)
  const auto page_of = [&](const std::string& app, std::string& url) -> ix::HttpResponsePtr {
    const auto r = ProcessRunner::run_sync({cli, "app", "open", app, root.string(), "--no-open", "--json"}, {}, {},
                                           std::chrono::seconds(60));
    const json said = json::parse(r.stdout_text, nullptr, false);
    if (!r.ok() || !said.is_object() || !said.contains("url") || !said["url"].is_string())
      return refuse(502, say("simplicial.msg.paperboat-said",
                             {{"why", said.is_object() && said.contains("error") && said["error"].is_string()
                                          ? said["error"].get<std::string>()
                                          : "can't open " + app}}));
    url = said["url"].get<std::string>();
    if (url.empty() || url.back() != '/') url += '/';
    return nullptr;
  };
  // POST: Open in Malachite (the well's menu): Malachite's page on this hub, for the page to go to (QA of Morph mode, B3:
  // it opened a second window and server, whatever the setting said)
  if (path == "/__paperboat/hub/malachite") {
    if (request->method != "POST" || !from_page(request))
      return refuse(405, say("simplicial.msg.post-from-page", {{"what", ""}}));
    std::string url;
    if (auto refused = page_of("malachite", url)) return refused;
    return respond(200, "application/json", json{{"url", url}}.dump());
  }
  // POST /__paperboat/hub/open?hub=|folder=&path=<in it>&app=<name>: another app's page on this hub or folder, at that
  // file (`paperboat app open <app> <root> --no-open`, `?open=<path>`): a file the hub tree picks that the app opens
  if (path == "/__paperboat/hub/open") {
    if (request->method != "POST" || !from_page(request))
      return refuse(405, say("simplicial.msg.post-from-page", {{"what", ""}}));
    const std::string app = query(request->uri, "app"), rel = query(request->uri, "path");
    const bool named = !app.empty() && std::all_of(app.begin(), app.end(), [](char c) {
      return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-';
    });
    const auto at = hubs::inside(root, rel);
    if (!named || !at || !fs::is_regular_file(*at, ec))
      return refuse(400, say("simplicial.msg.request", {{"why", "an app and a file in the hub or folder"}}));
    std::string url;
    if (auto refused = page_of(app, url)) return refused;
    std::string open;  // the path, percent-encoded but for what a path keeps
    for (const unsigned char c : at->lexically_relative(fs::weakly_canonical(root, ec)).generic_string()) {
      if (std::isalnum(c) || std::strchr("-._~/", c)) open += static_cast<char>(c);
      else open += "%" + std::string(1, "0123456789ABCDEF"[c >> 4]) + "0123456789ABCDEF"[c & 15];
    }
    return respond(200, "application/json", json{{"url", url + "?open=" + open}}.dump());
  }
  if (path != "/__paperboat/hub/file") return refuse(404, say("simplicial.msg.not-found"));
  const auto file = hubs::inside(root, query(request->uri, "path"));
  // a screenshot Save writes (only a write: what it writes isn't a file Simplicial opens or remembers)
  const bool shot = request->method == "POST" && screenshot_file(query(request->uri, "path"), request->body);
  if (!file ||
      (!shot && file->extension() != ".psf" && file->extension() != ".pss"))  // a flow, or a subsystem file (#235)
    return refuse(400, say("simplicial.msg.not-a-flow-file"));
  if (shot && request->body.size() > kShotMax)
    return refuse(413, say("simplicial.msg.bad-request", {{"why", "a screenshot is at most 32 MiB"}}));
  if (shot && fs::is_symlink(fs::symlink_status(root / query(request->uri, "path"), ec)))
    return refuse(400, say("simplicial.msg.bad-request", {{"why", "a screenshot isn't written through a link"}}));
  const std::string hub = query(request->uri, "folder").empty() ? query(request->uri, "hub") : "";
  if (request->method == "GET") {
    std::ifstream in(*file, std::ios::binary);
    if (!in) return refuse(404, say("simplicial.msg.not-found"));
    std::stringstream body;
    body << in.rdbuf();
    workspace::remember("file", *file, hub);
    return respond(200, "application/json", body.str());
  }
  if (request->method != "POST" || !from_page(request))
    return refuse(405, say("simplicial.msg.post-from-page", {{"what", " writes a file"}}));
  // only into the folder or hub this window has open (simplicial#435): `folder=` or `hub=` is that place, by any name
  // (a link to it too), never another one, one inside it or around it; the path stays in it (hubs::inside)
  if (const fs::path open = opened_root(); open.empty() || canonical_or_normal(root) != open)
    return refuse(403, say("simplicial.msg.not-this-folder"));
  if (examples::inside(*file))  // read-only (paperboat#75): the banner's Copy makes one to change
    return refuse(403, say("simplicial.msg.example-read-only", {{"name", file->filename().string()}}));
  // to a temp file, then renamed: a sync client never sees half a file
  fs::create_directories(file->parent_path(), ec);
  const fs::path tmp = file->string() + ".saving";
  fs::remove(tmp, ec);  // a link left at the temporary name goes, never written through
  {
    std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
    out << request->body;
    if (!out) return refuse(500, say("simplicial.msg.cant-write", {{"name", file->filename().string()}}));
  }
  fs::rename(tmp, *file, ec);
  if (ec) {
    fs::remove(tmp, ec);
    return refuse(500, say("simplicial.msg.cant-write", {{"name", file->filename().string()}}));
  }
  if (!shot) workspace::remember("file", *file, hub);
  return respond(200, "application/json", "{}");
}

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

}  // namespace

// Where Julix shares into the page's server (its record's ws_url); the page itself is never a station.
constexpr const char* kSharePath = "/__paperboat/share";

int serve_files(const fs::path& dir, int port, const std::string& host, const fs::path& folder) {
  server_id();  // before anything is started: a restart's id leaves the environment
  toolkit::paperboat_in_background();  // long-lived: a slow paperboat never holds a page
  ix::initNetSystem();
  std::error_code ec;
  if (!folder.empty()) {
    if (!fs::is_directory(folder, ec)) {
      std::cerr << "error: " << folder.string() << " is not a folder\n";
      return 1;
    }
    // `paperboat example open` started this server: its folder is that example (paperboat/docs/apps.md)
    if (const char* id = std::getenv("PAPERBOAT_EXAMPLE"); id && *id) examples::opened_at(fs::absolute(folder, ec));
    current_workspace = workspace::place_of(fs::absolute(folder, ec), hubs::known(paperboat_cli()));
    workspace::remember(current_workspace["kind"], current_workspace["root"].get<std::string>(),
                        current_workspace.value("hub", ""));
  }
  const fs::path root = fs::weakly_canonical(dir, ec);
  ix::HttpServer server(port, host);
  // Julix's variables (server/share.ts) without a station: Julix finds this server by its record, as it finds a
  // station, and sends `variables.set` with its `source` on a WebSocket; the page reads them here
  // (/__paperboat/variables.remote) and hands them to its station, a later one too.
  std::mutex live_mutex;
  LiveLists live;
  server.setOnClientMessageCallback(
      guarded_ws([&](std::shared_ptr<ix::ConnectionState> conn, ix::WebSocket& ws, const ix::WebSocketMessagePtr& msg) {
        const std::string& id = conn->getId();
        // Julix comes to the record's path; anything else is a page taking this server for its station: it isn't one, and
        // the close lets the page say so (Choose a station)
        if (msg->type == ix::WebSocketMessageType::Open && msg->openInfo.uri != kSharePath)
          return ws.close(4404, "not a station");
        // what Julix shares is this computer's own (#174)
        if (msg->type == ix::WebSocketMessageType::Open &&
            (!from_here(conn->getRemoteIp()) || !this_computer(msg->openInfo.headers)))
          return ws.close(4403, "only for this computer");
        std::lock_guard lock(live_mutex);
        if (msg->type == ix::WebSocketMessageType::Close) {
          live.drop(id);
        } else if (msg->type == ix::WebSocketMessageType::Message) {
          const json m = json::parse(msg->str, nullptr, false);
          if (m.is_object() && m.value("type", "") == "variables.set" && m.contains("source") &&
              m["source"].is_string() && !m["source"].get<std::string>().empty())
            live.set(id, m.value("variables", json::array()), m["source"].get<std::string>());
        }
      }));
  server.setOnConnectionCallback(guarded_http(
      [&root, &live_mutex, &live](const ix::HttpRequestPtr& request, const std::shared_ptr<ix::ConnectionState>& conn) {
        if (!this_computer(request->headers)) return refuse(403, say("simplicial.msg.not-here"));
        std::string path = decode(request->uri.substr(0, request->uri.find('?')));
        if (path == "/__paperboat/variables.remote") {
          std::lock_guard lock(live_mutex);
          return respond(200, "application/json", json{{"source", live.label}, {"variables", live.merged}}.dump());
        }
        if (auto hub = hub_route(path, request, conn->getRemoteIp())) return hub;
        // The Station dialog lists what is running, like `paperboat list --json` does.
        if (path == "/__paperboat/stations") {
          nlohmann::json out = nlohmann::json::array();
          for (const auto& b : StationManager::list_running_stations()) {
            out.push_back({{"name", b.domain.empty() ? b.engine : b.domain},
                           {"engine", b.engine},
                           {"domain", b.domain},
                           {"port", b.port},
                           {"url", b.ws_url.empty() ? "ws://localhost:" + std::to_string(b.port) : b.ws_url}});
          }
          return respond(200, "application/json", out.dump());
        }
        // What each station is doing, starting ones included (pb#332), as `paperboat status --json` gives it:
        // the wait screen polls it while its station builds.
        if (path == "/__paperboat/status") return respond(200, "application/json", StationManager::status_json());
        // The toolkits' web parts (pb#353, simplicial#400), which the page loads at startup (board/toolkits.ts), and their
        // files: an installed toolkit's, which `toolkit install` bundled, else the one a station module's build put in the
        // paperboat home for a toolkit it links from the build image (paperboat#452; toolkit::web_parts).
        const std::string tk_prefix = "/__paperboat/toolkits";
        if (path == tk_prefix) {
          nlohmann::json out = nlohmann::json::array();
          std::error_code te;
          for (const auto& part : toolkit::web_parts(toolkit::find_repo_root())) {
            nlohmann::json t = {{"name", part.name}, {"js", tk_prefix + "/" + part.name + "/index.js"}};
            if (!part.version.empty()) t["version"] = part.version;
            if (fs::is_regular_file(part.dir / "index.css", te)) t["css"] = tk_prefix + "/" + part.name + "/index.css";
            out.push_back(t);
          }
          return respond(200, "application/json", out.dump());
        }
        if (path.starts_with(tk_prefix + "/")) {
          const std::string rest = path.substr(tk_prefix.size() + 1);  // <name>/<file>
          const auto slash = rest.find('/');
          if (slash != std::string::npos) {
            // web_part_file takes only a toolkit's name (no "..", no "/") and its index.js or index.css, really inside the
            // toolkits folder or the paperboat home's web-parts/ (no link out of them)
            const fs::path file =
                toolkit::web_part_file(toolkit::find_repo_root(), rest.substr(0, slash), rest.substr(slash + 1));
            if (!file.empty()) {
              std::ifstream in(file, std::ios::binary);
              std::stringstream body;
              body << in.rdbuf();
              return respond(200, content_type(file), body.str());
            }
          }
          return refuse(404, say("simplicial.msg.not-found"));
        }
        std::error_code e;
        fs::path file = fs::weakly_canonical(root / (path.size() > 1 ? path.substr(1) : "index.html"), e);
        const auto inside = file.lexically_relative(root);
        if (e || inside.empty() || *inside.begin() == "..") return refuse(404, say("simplicial.msg.not-found"));
        if (!fs::is_regular_file(file)) file = root / "index.html";  // the app's own routes
        std::ifstream in(file, std::ios::binary);
        if (!in) return refuse(404, say("simplicial.msg.not-found"));
        std::stringstream body;
        body << in.rdbuf();
        std::string text = body.str();
        // the page's first frame in the user's theme (a picked light or dark; system: the browser's own), before its script
        if (file.filename() == "index.html") {
          const json s = workspace::settings(paperboat_cli());
          const std::string theme = s.contains("theme") && s["theme"].is_string() ? s["theme"].get<std::string>() : "";
          if (const auto at = text.find("<html"); (theme == "light" || theme == "dark") && at != std::string::npos)
            text.insert(at + 5, " data-theme=\"" + theme + "\"");
        }
        return respond(200, content_type(file), text);
      }));
  if (auto [ok, error] = server.listen(); !ok) {
    std::cerr << "error: cannot serve the web app on port " << port << ": " << error << '\n';
    return 1;
  }
  server.start();
  // the record Julix finds it by (a page's: no station lists it); a stale one goes with its process
  RunningStation page;
  page.port = port;
  page.pid = platform::current_pid();
  page.engine = "page";
  page.page = true;
  page.cwd = fs::current_path(ec);
  page.ws_url = "ws://127.0.0.1:" + std::to_string(port) + kSharePath;
  StationManager::register_running_station(page);
  static int page_port = 0;
  page_port = port;
  // its own stop: a background install's CLI first (by its pid; it runs in a group of its own, so nothing else ends
  // it), then the server goes as it always did
  for (const int sig : {SIGINT, SIGTERM})
    std::signal(sig, [](int) {
      ProcessRunner::end_background();
      StationManager::unregister_running_station(page_port);
      std::_Exit(0);
    });
  std::cout << "Paperboat web app on http://localhost:" << port << "/  (Ctrl+C stops it)" << std::endl;
  server.wait();
  StationManager::unregister_running_station(port);
  return 0;
}

struct Server::State {
  State(Server::Pages p, int at)
      : pages(std::move(p)), info_page(pages()), station(info_page->info()), port(at), server(at, "127.0.0.1") {}
  Server::Pages pages;  // a page for each connection's session
  std::unique_ptr<Page> info_page;  // one more, for what the station is (its page's files, the running record)
  const PageInfo& station;
  int port;
  ix::HttpServer server;  // also upgrades WebSocket connections, on the same port
  std::mutex mutex;
  std::map<std::string, std::unique_ptr<Session>> sessions;  // by connection id
  LiveLists live;  // Julix's variables, shared by every session
  std::unique_ptr<PackageWatch> packages;  // toolkits installed anywhere while it serves (paperboat#258)

  void toolkits_changed(const json& change) {
    std::vector<Session*> targets;
    {
      std::lock_guard lock(mutex);
      for (auto& [id, session] : sessions) targets.push_back(session.get());
    }
    for (Session* session : targets) session->toolkits_changed(change);
  }

  void broadcast_remote() {
    std::vector<Session*> targets;
    json message;
    {
      std::lock_guard lock(mutex);
      message = live.message();
      for (auto& [id, session] : sessions) targets.push_back(session.get());
    }
    for (Session* session : targets) session->send_message(message);
  }

  void publish_remote(const std::string& connection, const json& variables, const std::string& label) {
    {
      std::lock_guard lock(mutex);
      live.set(connection, variables, label);
    }
    broadcast_remote();
  }

  void clear_remote(const std::string& connection) {
    {
      std::lock_guard lock(mutex);
      if (!live.drop(connection)) return;
    }
    broadcast_remote();
  }
};

Server::Server(const Station& station, int port) : Server([&station] { return native_page(station); }, port) {}

Server::Server(Pages pages, int port) : state_(std::make_unique<State>(std::move(pages), port)) {
  ix::initNetSystem();
  auto& s = *state_;
  s.server.setOnConnectionCallback(
      guarded_http([&s](const ix::HttpRequestPtr& request, const std::shared_ptr<ix::ConnectionState>&) {
        if (!this_computer(request->headers)) return refuse(403, say("simplicial.msg.not-here"));
        const std::string path = decode(request->uri.substr(0, request->uri.find('?')));
        if (path == "/variables.remote") {
          json variables;
          std::string label;
          {
            std::lock_guard lock(s.mutex);
            variables = s.live.merged;
            label = s.live.label;
          }
          return respond(200, "application/json", json{{"source", label}, {"variables", variables}}.dump());
        }
        return http(s.station, request);
      }));
  s.server.setOnClientMessageCallback(guarded_ws([&s](std::shared_ptr<ix::ConnectionState> conn, ix::WebSocket& ws,
                                                      const ix::WebSocketMessagePtr& msg) {
    const std::string& id = conn->getId();
    if (msg->type == ix::WebSocketMessageType::Open && !this_computer(msg->openInfo.headers)) {
      ws.close(4403, "not from a page on this computer");  // no session: what it sends next goes nowhere
    } else if (msg->type == ix::WebSocketMessageType::Open) {
      // sendText is thread-safe in IXWebSocket, so runs can send from their own thread.
      auto session = std::make_unique<Session>(
          s.pages(), [&ws](const std::string& text) { ws.sendText(text); },
          [&s, id](const json& variables, const std::string& label) { s.publish_remote(id, variables, label); },
          [&s] {
            std::lock_guard lock(s.mutex);
            return s.live.merged;
          });
      Session* created = nullptr;
      json remote_snapshot;
      std::string remote_label;
      {
        std::lock_guard lock(s.mutex);
        created = session.get();
        s.sessions[id] = std::move(session);
        remote_snapshot = s.live.merged;
        remote_label = s.live.label;
      }
      // A client that opens gets what Julix shares now, none too: the page takes them only from here (#175).
      if (created)
        created->send_message({{"type", "variables.remote"}, {"source", remote_label}, {"variables", remote_snapshot}});
    } else if (msg->type == ix::WebSocketMessageType::Close) {
      std::unique_ptr<Session> gone;  // destroyed outside the lock: joins its run
      {
        std::lock_guard lock(s.mutex);
        if (auto it = s.sessions.find(id); it != s.sessions.end()) gone = std::move(it->second), s.sessions.erase(it);
      }
      s.clear_remote(id);
      // A run's own send can be what finds the socket closed: this callback then runs on the
      // run's thread, which can't join itself (that aborted the station). Mute the session and
      // let another thread stop and join it.
      if (gone && gone->on_own_thread()) {
        gone->close();
        std::thread([dying = std::move(gone)]() mutable { dying.reset(); }).detach();
      }
    } else if (msg->type == ix::WebSocketMessageType::Message) {
      Session* session = nullptr;
      {
        std::lock_guard lock(s.mutex);
        if (auto it = s.sessions.find(id); it != s.sessions.end()) session = it->second.get();
      }
      if (session) session->on_message(msg->str);  // each connection has its own callback thread
    }
  }));
}

Server::~Server() { stop(); }

const std::string& Server::engine() const { return state_->station.engine; }

std::string Server::start() {
  if (auto [ok, error] = state_->server.listen(); !ok) return error;
  state_->server.start();

  const PageInfo& info = state_->station;
  RunningStation rb;
  rb.port = state_->port;
  rb.pid = platform::current_pid();
  rb.engine = info.engine;
  rb.domain = info.domain;
  rb.cwd = std::filesystem::current_path();
  rb.station_dir = info.dir;
  rb.executable = "";
  rb.ws_url = "ws://localhost:" + std::to_string(state_->port);
  rb.started_at = 0;
  StationManager::register_running_station(rb);
  // a toolkit installed, updated or removed anywhere: each page hears it and offers a restart (paperboat#258)
  state_->packages =
      std::make_unique<PackageWatch>([s = state_.get()](const json& change) { s->toolkits_changed(change); });

  set_restart_handler([this] {
    StationManager::unregister_running_station(state_->port);
    state_->server.stop();
    exec_remembered_args();
  });
  return {};
}

void Server::stop() {
  StationManager::unregister_running_station(state_->port);
  state_->packages.reset();
  set_restart_handler(nullptr);
  state_->server.stop();
  std::lock_guard lock(state_->mutex);
  state_->sessions.clear();
}

int serve(const Station& station, int port) {
  return serve([&station] { return native_page(station); }, port);
}

int serve(Server::Pages pages, int port) {
  toolkit::paperboat_in_background();  // long-lived: a slow paperboat never holds a page
  Server server(std::move(pages), port);
  if (auto error = server.start(); !error.empty()) {
    std::cerr << "cannot listen on port " << port << ": " << error << '\n';
    return 1;
  }
  std::cout << "paperboat station (" << server.engine() << ") on ws://localhost:" << port << std::endl;
  for (;;) std::this_thread::sleep_for(std::chrono::hours(1));
}

}  // namespace paperboat::core
