// What only this computer may ask (#136, #173, #174): a station's WebSocket refuses another site's page (its
// Origin), and the page server's routes refuse a name that isn't this computer's (DNS rebinding) and its share
// socket another site's page.

#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <catch2/catch_test_macros.hpp>
#include <ixwebsocket/IXNetSystem.h>
#include <ixwebsocket/IXWebSocket.h>

#include "paperboat/core/process.hpp"
#include "paperboat/core/server.hpp"
#include "rig.hpp"

namespace core = paperboat::core;
namespace fs = std::filesystem;

namespace {

int test_port() { return 22000 + static_cast<int>(std::chrono::steady_clock::now().time_since_epoch().count() % 900); }

// The status line the server answers a GET of `path` with, asked as `host` ("" when nothing answers).
std::string status_of(int port, const std::string& path, const std::string& host) {
  const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  std::string out;
  if (::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0) {
    const std::string req = "GET " + path + " HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\n\r\n";
    (void)::send(fd, req.data(), req.size(), 0);
    char buf[512];
    for (ssize_t n; (n = ::recv(fd, buf, sizeof buf, 0)) > 0;) out.append(buf, static_cast<std::size_t>(n));
  }
  ::close(fd);
  return out.substr(0, out.find("\r\n"));
}

// The whole answer (status line, headers, body) to `method path` from this computer's page (its own header).
std::string answer_of(int port, const std::string& method, const std::string& path, const std::string& body = "") {
  const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  std::string out;
  if (::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0) {
    const std::string req = method + " " + path + " HTTP/1.1\r\nHost: 127.0.0.1:" + std::to_string(port) +
                            "\r\nX-Paperboat-Page: 1\r\nContent-Length: " + std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body;
    (void)::send(fd, req.data(), req.size(), 0);
    char buf[4096];
    for (ssize_t n; (n = ::recv(fd, buf, sizeof buf, 0)) > 0;) out.append(buf, static_cast<std::size_t>(n));
  }
  ::close(fd);
  return out;
}

// A WebSocket to `url` from `origin` ("": no Origin, a program), asking by the name `host` ("": the url's): whether
// the server answered it (a message came) and the code it closed with (0: still open).
struct Opened {
  bool answered = false;
  int closed = 0;
};
Opened open_from(const std::string& url, const std::string& origin, const std::string& host = "") {
  ix::WebSocket ws;
  ws.setUrl(url);
  ws.disableAutomaticReconnection();
  ix::WebSocketHttpHeaders headers;
  if (!origin.empty()) headers["Origin"] = origin;
  if (!host.empty()) headers["Host"] = host;
  ws.setExtraHeaders(headers);
  std::mutex mutex;
  Opened got;
  ws.setOnMessageCallback([&](const ix::WebSocketMessagePtr& m) {
    std::lock_guard lock(mutex);
    if (m->type == ix::WebSocketMessageType::Message) got.answered = true;
    if (m->type == ix::WebSocketMessageType::Close) got.closed = m->closeInfo.code;
  });
  ws.start();
  // an answer, or a close, within 10 s (a station under load builds its hello slowly); then a little longer, for a
  // close that follows an open
  for (int i = 0; i < 1000; ++i) {
    {
      std::lock_guard lock(mutex);
      if (got.answered || got.closed) break;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  }
  std::this_thread::sleep_for(std::chrono::milliseconds(200));
  Opened seen;
  {
    std::lock_guard lock(mutex);
    seen = got;
  }
  ws.stop();  // its own close comes in too: not the server's
  return seen;
}

}  // namespace

TEST_CASE("a station's WebSocket takes a page on this computer or a program, not another site's page") {
  ix::initNetSystem();
  static const core::Station station{.engine = "test", .catalog = &rig::catalog()};
  const int port = test_port();
  core::Server server(station, port);
  REQUIRE(server.start().empty());
  const std::string url = "ws://127.0.0.1:" + std::to_string(port);
  for (const std::string ok : {"", "http://127.0.0.1:30471", "http://localhost:51301", "http://[::1]:8080", "http://localhost"}) {
    INFO(ok);
    const auto got = open_from(url, ok);
    CHECK(got.answered);
    CHECK(got.closed == 0);
  }
  for (const std::string refused : {"https://evil.example", "http://localhost.evil.example", "http://127.0.0.1.evil.example:80", "null", "file://"}) {
    INFO(refused);
    const auto got = open_from(url, refused);
    CHECK_FALSE(got.answered);  // no hello, nor the open flow
    CHECK(got.closed == 4403);
  }
  // nor by another site's name that its DNS rebinds to 127.0.0.1 (the browser then sends that site's origin as its own)
  const auto rebound = open_from(url, "", "evil.example:" + std::to_string(port));
  CHECK_FALSE(rebound.answered);
  CHECK(rebound.closed == 4403);

  // its HTTP routes likewise: the live variables, its page's bridge
  const std::string here = "127.0.0.1:" + std::to_string(port);
  for (const std::string route : {"/variables.remote", "/paperboat/station.js"}) {
    INFO(route);
    CHECK(status_of(port, route, here) == "HTTP/1.1 200 OK");
    CHECK(status_of(port, route, "evil.example:" + std::to_string(port)).starts_with("HTTP/1.1 403"));
  }
}

#ifdef PAPERBOAT_TEST_CLI
TEST_CASE("the page server answers its routes only to this computer's name, and shares only with this computer") {
  ix::initNetSystem();
  // an app folder of its own: the page (any index.html), and the marks of an engine root
  const fs::path root = fs::temp_directory_path() / ("pb_local_only_" + std::to_string(::getpid()));
  fs::remove_all(root);
  fs::create_directories(root / "web" / "dist");
  fs::create_directories(root / "engine" / "toolkit");
  std::ofstream(root / "commands.toml") << "";
  std::ofstream(root / "web" / "dist" / "index.html") << "<!doctype html>";
  const int port = test_port();
  const int pid = core::ProcessRunner::run_detached({PAPERBOAT_TEST_CLI, "web", "start", "--port", std::to_string(port), "--folder", root.string()},
                                                    root, {{"PAPERBOAT_ROOT", root.string()}, {"PAPERBOAT_NO_SCRATCHPAD", "1"}, {"PAPERBOAT_BIN", "false"}},
                                                    root / "web.log");
  REQUIRE(pid > 0);
  const std::string here = "127.0.0.1:" + std::to_string(port);
  for (int i = 0; i < 100 && status_of(port, "/", here).empty(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));

  // every route: what each one answers this computer's names, and a 403 to another site's name that its DNS rebinds
  // to 127.0.0.1 (the browser takes the page server for that site's own, and lets the site read what it answers)
  const std::vector<std::string> routes = {"/", "/index.html", "/__paperboat/variables.remote", "/__paperboat/status", "/__paperboat/stations",
                                           "/__paperboat/toolkits", "/__paperboat/workspace", "/__paperboat/recent", "/__paperboat/settings",
                                           "/__paperboat/hubs", "/__paperboat/examples", "/__paperboat/station/log?port=1",
                                           "/__paperboat/station/find?name=x", "/__paperboat/hub/files?folder=" + root.string(),
                                           "/__paperboat/hub/apps", "/__paperboat/hub/sessions", "/__paperboat/package/check",
                                           "/__paperboat/package/install"};
  for (const auto& route : routes) {
    INFO(route);
    for (const std::string& ok : {here, "localhost:" + std::to_string(port), "[::1]:" + std::to_string(port)})
      CHECK_FALSE(status_of(port, route, ok).starts_with("HTTP/1.1 403"));
    for (const std::string& rebound : {"evil.example:" + std::to_string(port), std::string("localhost.evil.example"), std::string()})
      CHECK(status_of(port, route, rebound).starts_with("HTTP/1.1 403"));
  }

  const std::string share = "ws://" + here + "/__paperboat/share";
  CHECK(open_from(share, "").closed == 0);  // Julix
  CHECK(open_from(share, "https://evil.example").closed == 4403);
  CHECK(open_from(share, "", "evil.example:" + std::to_string(port)).closed == 4403);

  core::ProcessRunner::kill_pid(pid);
  fs::remove_all(root);
}

// The hub's other apps (paperboat-ui#129, simplicial#223): the installed apps and what runs, as the CLI lists them,
// and another app's page at a file of the hub tree (`app open <app> <root> --no-open`, `?open=` the file's path).
TEST_CASE("the page server lists the CLI's apps and sessions, and opens a file of the folder in another app") {
  ix::initNetSystem();
  const fs::path root = fs::temp_directory_path() / ("pb_hub_apps_" + std::to_string(::getpid()));
  fs::remove_all(root);
  fs::create_directories(root / "web" / "dist");
  fs::create_directories(root / "engine" / "toolkit");
  fs::create_directories(root / "ws" / "notes");
  std::ofstream(root / "commands.toml") << "";
  std::ofstream(root / "web" / "dist" / "index.html") << "<!doctype html>";
  std::ofstream(root / "ws" / "notes" / "step 1.md") << "# Step\n";
  const fs::path cli = root / "paperboat", said = root / "said";
  std::ofstream(cli) << "#!/bin/sh\necho \"$*\" >> " << said.string() << "\ncase \"$1 $2\" in\n"
                     << "  \"app list\") echo '[{\"name\":\"malachite\",\"label\":\"Malachite\",\"opens\":[\"md\"],\"installed\":{}}]' ;;\n"
                     << "  \"session list\") echo '[{\"id\":\"malachite-1\",\"app\":\"malachite\",\"url\":\"http://127.0.0.1:30474/\",\"project\":\"/w\"}]' ;;\n"
                     << "  \"app open\") echo '{\"url\":\"http://127.0.0.1:30474\"}' ;;\n  *) exit 1 ;;\nesac\n";
  fs::permissions(cli, fs::perms::owner_all);
  const int port = test_port();
  const int pid = core::ProcessRunner::run_detached({PAPERBOAT_TEST_CLI, "web", "start", "--port", std::to_string(port), "--folder", root.string()},
                                                    root, {{"PAPERBOAT_ROOT", root.string()}, {"PAPERBOAT_NO_SCRATCHPAD", "1"}, {"PAPERBOAT_BIN", cli.string()}},
                                                    root / "web.log");
  REQUIRE(pid > 0);
  for (int i = 0; i < 100 && status_of(port, "/", "127.0.0.1:" + std::to_string(port)).empty(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));

  CHECK(answer_of(port, "GET", "/__paperboat/hub/apps").find(R"("name":"malachite")") != std::string::npos);
  CHECK(answer_of(port, "GET", "/__paperboat/hub/sessions").find(R"("project":"/w")") != std::string::npos);
  const std::string folder = "folder=" + (root / "ws").string();
  const std::string opened = answer_of(port, "POST", "/__paperboat/hub/open?" + folder + "&path=notes%2Fstep%201.md&app=malachite");
  CHECK(opened.starts_with("HTTP/1.1 200"));
  CHECK(opened.find(R"({"url":"http://127.0.0.1:30474/?open=notes/step%201.md"})") != std::string::npos);
  // a GET, a name that isn't an app's, a file outside the folder or not there: refused, and the CLI never asked
  CHECK(answer_of(port, "GET", "/__paperboat/hub/open?" + folder + "&path=notes%2Fstep%201.md&app=malachite").starts_with("HTTP/1.1 405"));
  CHECK(answer_of(port, "POST", "/__paperboat/hub/open?" + folder + "&path=notes%2Fstep%201.md&app=..%2Fx").starts_with("HTTP/1.1 400"));
  CHECK(answer_of(port, "POST", "/__paperboat/hub/open?" + folder + "&path=..%2Fcommands.toml&app=malachite").starts_with("HTTP/1.1 400"));
  CHECK(answer_of(port, "POST", "/__paperboat/hub/open?" + folder + "&path=gone.md&app=malachite").starts_with("HTTP/1.1 400"));
  std::ifstream in(said);
  std::string line;
  int opens = 0;
  while (std::getline(in, line)) opens += line.starts_with("app open malachite " + (root / "ws").string() + " --no-open");
  CHECK(opens == 1);

  core::ProcessRunner::kill_pid(pid);
  fs::remove_all(root);
}

// What a .pss needs (paperboat#259, #282): the page asks the CLI (`package check --needs`, the one version rule) and
// installs what it offers (`package install <package>@<version>`); a refusal is the CLI's words; only from the page.
TEST_CASE("the page server checks a file's needs with the CLI and installs what it offers") {
  ix::initNetSystem();
  const fs::path root = fs::temp_directory_path() / ("pb_needs_" + std::to_string(::getpid()));
  fs::remove_all(root);
  fs::create_directories(root / "web" / "dist");
  fs::create_directories(root / "engine" / "toolkit");
  std::ofstream(root / "commands.toml") << "";
  std::ofstream(root / "web" / "dist" / "index.html") << "<!doctype html>";
  const fs::path cli = root / "paperboat", said = root / "said";
  std::ofstream(cli) << "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " << said.string() << "\ncase \"$1 $2 $3\" in\n"
                     << "  \"package check --needs\") echo '[{\"kind\":\"toolkit\",\"name\":\"control\",\"range\":\"^0.3.1\",\"state\":\"missing\",\"have\":null,"
                     << "\"from\":null,\"install\":{\"package\":\"control\",\"version\":\"0.3.1\",\"update\":false}}]' ;;\n"
                     << "  \"package install control@0.3.1\") exit 0 ;;\n"
                     << "  \"package install mpc@0.2.0\") echo 'mpc can'\"'\"'t be installed: ControlSystems 1.10 needs Polynomials 4' >&2; exit 1 ;;\n"
                     << "  *) exit 1 ;;\nesac\n";
  fs::permissions(cli, fs::perms::owner_all);
  const int port = test_port();
  const int pid = core::ProcessRunner::run_detached({PAPERBOAT_TEST_CLI, "web", "start", "--port", std::to_string(port), "--folder", root.string()},
                                                    root, {{"PAPERBOAT_ROOT", root.string()}, {"PAPERBOAT_NO_SCRATCHPAD", "1"}, {"PAPERBOAT_BIN", cli.string()}},
                                                    root / "web.log");
  REQUIRE(pid > 0);
  for (int i = 0; i < 100 && status_of(port, "/", "127.0.0.1:" + std::to_string(port)).empty(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));

  const std::string needs = R"([{"kind":"toolkit","name":"control","range":"^0.3.1"}])";
  const std::string checked = answer_of(port, "POST", "/__paperboat/package/check", needs);
  CHECK(checked.starts_with("HTTP/1.1 200"));
  CHECK(checked.find(R"("install":{"package":"control","update":false,"version":"0.3.1"})") != std::string::npos);
  CHECK(answer_of(port, "POST", "/__paperboat/package/check", "control").starts_with("HTTP/1.1 400"));
  CHECK(answer_of(port, "POST", "/__paperboat/package/install?package=control&version=0.3.1").starts_with("HTTP/1.1 200"));
  const std::string refused = answer_of(port, "POST", "/__paperboat/package/install?package=mpc&version=0.2.0");
  CHECK(refused.starts_with("HTTP/1.1 502"));
  CHECK(refused.find("ControlSystems 1.10 needs Polynomials 4") != std::string::npos);
  // a GET, or words that would be an option or a path: refused, and the CLI never asked
  CHECK(answer_of(port, "GET", "/__paperboat/package/install?package=control&version=0.3.1").starts_with("HTTP/1.1 405"));
  CHECK(answer_of(port, "POST", "/__paperboat/package/install?package=--from&version=0.3.1").starts_with("HTTP/1.1 400"));
  CHECK(answer_of(port, "POST", "/__paperboat/package/install?package=control&version=..%2Fx").starts_with("HTTP/1.1 400"));
  std::ifstream in(said);
  std::vector<std::string> lines;
  for (std::string line; std::getline(in, line);)
    if (line.starts_with("package ")) lines.push_back(line);  // the server asks other things as it starts (hub list, …)
  CHECK(lines == std::vector<std::string>{"package check --needs " + needs + " --json", "package install control@0.3.1", "package install mpc@0.2.0"});

  core::ProcessRunner::kill_pid(pid);
  fs::remove_all(root);
}
#endif
