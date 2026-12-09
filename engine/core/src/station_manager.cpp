#include "paperboat/core/station_manager.hpp"

#ifndef PAPERBOAT_VERSION
#define PAPERBOAT_VERSION "0.0.0-dev"
#endif

#include <algorithm>
#include <cmath>
#include <functional>
#include <array>
#include <chrono>
#include <csignal>
#include <cstdlib>
#include <cstring>
#include <cctype>
#include <fstream>
#include <iterator>
#include <optional>
#include <iostream>
#include <sstream>
#include <thread>
#include <tuple>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <winsock2.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>
#include <windows.h>
#else
#include <dirent.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <sys/stat.h>
#include <unistd.h>
#endif
#ifdef __APPLE__
#include <arpa/inet.h>  // ntohs
#include <libproc.h>    // proc_listpids, proc_pidfdinfo
#endif

#include <nlohmann/json.hpp>
#include <toml++/toml.hpp>

#include "paperboat/core/examples.hpp"
#include "paperboat/core/server.hpp"
#include "paperboat/core/process.hpp"
#include "paperboat/core/run.hpp"
#include "paperboat/toolkit/descriptor.hpp"
#include "paperboat/toolkit/installer.hpp"
#include "paperboat/toolkit/platform.hpp"
#include "paperboat/toolkit/solve.hpp"

namespace paperboat::core {
namespace {

// Sockets, the same calls on POSIX and Winsock.
#ifdef _WIN32
using sock_t = SOCKET;
using sock_len = int;
constexpr sock_t kNoSock = INVALID_SOCKET;
void net_init() {
  static const bool once = [] {
    WSADATA data;
    return WSAStartup(MAKEWORD(2, 2), &data) == 0;
  }();
  (void)once;
}
void close_sock(sock_t s) { closesocket(s); }
void set_nonblocking(sock_t s) {
  u_long on = 1;
  ioctlsocket(s, FIONBIO, &on);
}
bool connect_pending() { return WSAGetLastError() == WSAEWOULDBLOCK; }
#else
using sock_t = int;
using sock_len = socklen_t;
constexpr sock_t kNoSock = -1;
void net_init() {}
void close_sock(sock_t s) { close(s); }
void set_nonblocking(sock_t s) { fcntl(s, F_SETFL, O_NONBLOCK); }
bool connect_pending() { return errno == EINPROGRESS; }
#endif

using nlohmann::json;
namespace fs = std::filesystem;

// Optional packages compiled into this binary (opencv, optimization). core cannot link them
// (they are optional), so the CLI installs this hook before check_station.
std::function<void(toolkit::Registry&)>& registry_extension() {
  static std::function<void(toolkit::Registry&)> extension;
  return extension;
}

// station.toml's [run] for the station process (core main reads PAPERBOAT_RUN).
std::vector<std::pair<std::string, std::string>> run_env(const StationManifest& m, const StationRunOptions& opts) {
  std::vector<std::pair<std::string, std::string>> env;
  if (!m.run_settings.empty()) env.emplace_back("PAPERBOAT_RUN", m.run_settings);
  if (!opts.record.empty()) {
    std::error_code ec;
    const auto dir = std::filesystem::absolute(opts.record, ec).lexically_normal();
    env.emplace_back("PAPERBOAT_RECORD", (ec ? std::filesystem::path(opts.record) : dir).string());
    env.emplace_back("PAPERBOAT_VERSION", PAPERBOAT_VERSION);
    if (!opts.command.empty()) env.emplace_back("PAPERBOAT_COMMAND", opts.command);
    if (!m.version.empty()) env.emplace_back("PAPERBOAT_STATION_VERSION", m.version);
  }
  return env;
}

// A Julia or Python station's process: this engine's `host <dir>` (remote.cpp), before its options.
std::vector<std::string> remote_command(const fs::path& dir) {
  return {platform::exe_path().string(), "host", fs::absolute(dir).string()};
}

// Julia is isolated per station: its own depot, project and load path (#322).
std::vector<std::pair<std::string, std::string>> isolated_julia_env(const fs::path& dir) {
  std::vector<std::pair<std::string, std::string>> env;
  env.emplace_back("JULIA_PROJECT", dir.string());
  env.emplace_back("JULIA_DEPOT_PATH", (dir / ".julia").string());
  env.emplace_back("JULIA_LOAD_PATH", "@:@stdlib");
  env.emplace_back("JULIA_NUM_THREADS", "1");
  return env;
}

using toolkit::sdk_dir;

int64_t current_timestamp() {
  return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

double seconds_since(std::chrono::steady_clock::time_point start) {
  return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
}

std::string ws_url(int port) { return "ws://localhost:" + std::to_string(port); }

// A record's address only on this machine: ws://(127.0.0.1|[::1]|localhost):<port>, then the end or a
// path (Julix's LOCAL). Anchored there, so no userinfo gets by (ws://127.0.0.1:1@evil.example/ is evil's).
bool local_ws(std::string_view url) {
  for (const std::string_view host : {"ws://127.0.0.1:", "ws://[::1]:", "ws://localhost:"}) {
    if (!url.starts_with(host)) continue;
    std::size_t at = host.size();
    while (at < url.size() && std::isdigit(static_cast<unsigned char>(url[at]))) ++at;
    return at > host.size() && (at == url.size() || url[at] == '/');
  }
  return false;
}

void add_unique(std::vector<std::string>& list, const std::string& item) {
  if (std::ranges::find(list, item) == list.end()) list.push_back(item);
}

// The executable a C++ station's build made: the first `paperboat-*` file in `build_dir`
// that isn't an object or an archive. A multi-config generator (Visual Studio) puts it a folder
// down, per configuration; on Windows only the .exe counts (next to it are .pdb, .ilk, ...).
fs::path built_binary(const fs::path& build_dir) {
  std::error_code ec;
  for (const fs::path& dir : {build_dir, build_dir / "Release", build_dir / "RelWithDebInfo", build_dir / "MinSizeRel",
                              build_dir / "Debug"}) {
    for (const auto& entry : fs::directory_iterator(dir, ec)) {
      if (!entry.is_regular_file()) continue;
      const auto name = entry.path().filename().string();
      if (!name.starts_with("paperboat-")) continue;
#ifdef _WIN32
      if (entry.path().extension() == ".exe") return entry.path();
#else
      if (!name.ends_with(".o") && !name.ends_with(".a")) return entry.path();
#endif
    }
  }
  return {};
}

#ifdef _WIN32
bool is_junction(const fs::path& p) {
  std::error_code ec;
  return fs::symlink_status(p, ec).type() == fs::file_type::junction;
}

// Where cmake builds a station on Windows. Its tools stop at 260 characters (MSBuild's file
// tracker, the linker), and a station in a checkout builds the engine's dependencies under
// <station>/build/_deps/sundials-build/src/... (a toolkit's example sits five folders deep in the
// engine already). So when <station>/build would be long, the build lives in
// %LOCALAPPDATA%\paperboat\b\<hash>, and <station>/build is a junction to it: everything that
// looks in <station>/build still finds it. A junction needs no administrator rights.
fs::path cmake_build_dir(const fs::path& station_dir, const fs::path& build_dir) {
  std::error_code ec;
  if (is_junction(build_dir)) {
    const fs::path target = fs::canonical(build_dir, ec);
    return ec ? build_dir : target;
  }
  if (fs::exists(build_dir, ec) || build_dir.string().size() < 80) return build_dir;
  const char* local = std::getenv("LOCALAPPDATA");
  if (!local || !*local) return build_dir;
  char name[17];
  std::snprintf(name, sizeof name, "%016zx", std::hash<std::string>{}(fs::weakly_canonical(station_dir, ec).string()));
  const fs::path target = fs::path(local) / "paperboat" / "b" / std::string(name, 10);
  fs::create_directories(target, ec);
  if (ec) return build_dir;
  const auto link = ProcessRunner::run_sync({"cmd", "/c", "mklink", "/J", build_dir.string(), target.string()});
  return link.ok() && is_junction(build_dir) ? target : build_dir;
}
#endif

// `name.pkk` is a common typo for `name.pst`: take the .pst when only it exists.
fs::path fix_pkk_typo(fs::path p) {
  if (!fs::exists(p) && p.extension() == ".pkk") {
    fs::path pst = p;
    pst.replace_extension(".pst");
    if (fs::exists(pst)) p = pst;
  }
  return p;
}

// A packed station: a .pst (or .paperboat-pkg, or the .pkk typo) file.
bool is_package(const fs::path& p) {
  return fs::is_regular_file(p) &&
         (p.extension() == ".pst" || p.extension() == ".paperboat-pkg" || p.extension() == ".pkk");
}

// `--var k=v` for each of the run's variables.
void append_vars(std::vector<std::string>& args, const StationRunOptions& opts) {
  for (const auto& [k, v] : opts.vars) {
    args.push_back("--var");
    args.push_back(k + "=" + v);
  }
}

// What a failed helper process said: its stdout, else its stderr.
const std::string& output_of(const ProcessResult& r) { return !r.stdout_text.empty() ? r.stdout_text : r.stderr_text; }

// Why a cmake step failed: what it wrote to stderr, else stdout. With neither it most likely never
// started (a package install with no CMake on PATH), which used to print an empty reason.
std::string cmake_failure(const ProcessResult& r) {
  if (!r.stderr_text.empty()) return r.stderr_text;
  if (!r.stdout_text.empty()) return r.stdout_text;
  return "cmake gave no output (exit " + std::to_string(r.exit_code) + "); is CMake 3.25+ installed and on PATH?";
}

}  // namespace

void StationManager::set_registry_extension(std::function<void(toolkit::Registry&)> extension) {
  registry_extension() = std::move(extension);
}

bool StationManager::is_port_listening(int port) {
  if (port <= 0 || port > 65535) return false;
  net_init();
  sock_t sock = socket(AF_INET, SOCK_STREAM, 0);
  if (sock == kNoSock) return false;

  // Set non-blocking for quick check
  set_nonblocking(sock);

  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);

  int res = connect(sock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
  if (res == 0) {
    close_sock(sock);
    return true;
  }

  if (connect_pending()) {
    fd_set fds;
    FD_ZERO(&fds);
    FD_SET(sock, &fds);
    timeval tv{.tv_sec = 0, .tv_usec = 30000};  // 30 ms
    if (select(static_cast<int>(sock) + 1, nullptr, &fds, nullptr, &tv) > 0) {
      int err = 0;
      sock_len len = sizeof(err);
      getsockopt(sock, SOL_SOCKET, SO_ERROR, reinterpret_cast<char*>(&err), &len);
      close_sock(sock);
      return err == 0;
    }
  }

  close_sock(sock);
  return false;
}

int StationManager::find_pid_by_port(int port) {
  if (port <= 0) return 0;

#ifdef _WIN32
  ULONG size = 0;
  GetExtendedTcpTable(nullptr, &size, FALSE, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0);
  std::vector<char> buf(size);
  if (GetExtendedTcpTable(buf.data(), &size, FALSE, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0) != NO_ERROR) return 0;
  const auto* table = reinterpret_cast<const MIB_TCPTABLE_OWNER_PID*>(buf.data());
  for (DWORD i = 0; i < table->dwNumEntries; ++i)
    if (ntohs(static_cast<u_short>(table->table[i].dwLocalPort)) == port)
      return static_cast<int>(table->table[i].dwOwningPid);
  return 0;
#elif defined(__APPLE__)
  // no /proc on macOS: walk each process's file descriptors with libproc and find the TCP
  // socket listening on `port`. Only processes of this user are readable, which is all the
  // stations paperboat starts.
  const int bytes = proc_listpids(PROC_ALL_PIDS, 0, nullptr, 0);
  if (bytes <= 0) return 0;
  std::vector<pid_t> pids(static_cast<std::size_t>(bytes) / sizeof(pid_t) + 64);
  const int got = proc_listpids(PROC_ALL_PIDS, 0, pids.data(), static_cast<int>(pids.size() * sizeof(pid_t)));
  if (got <= 0) return 0;
  pids.resize(static_cast<std::size_t>(got) / sizeof(pid_t));
  for (const pid_t pid : pids) {
    if (pid <= 0) continue;
    const int fd_bytes = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, nullptr, 0);
    if (fd_bytes <= 0) continue;
    std::vector<proc_fdinfo> fds(static_cast<std::size_t>(fd_bytes) / sizeof(proc_fdinfo));
    const int fd_got =
        proc_pidinfo(pid, PROC_PIDLISTFDS, 0, fds.data(), static_cast<int>(fds.size() * sizeof(proc_fdinfo)));
    if (fd_got <= 0) continue;
    fds.resize(static_cast<std::size_t>(fd_got) / sizeof(proc_fdinfo));
    for (const auto& fd : fds) {
      if (fd.proc_fdtype != PROX_FDTYPE_SOCKET) continue;
      socket_fdinfo si{};
      if (proc_pidfdinfo(pid, fd.proc_fd, PROC_PIDFDSOCKETINFO, &si, sizeof(si)) != static_cast<int>(sizeof(si)))
        continue;
      if (si.psi.soi_kind != SOCKINFO_TCP) continue;
      const auto& tcp = si.psi.soi_proto.pri_tcp;
      if (tcp.tcpsi_state == TSI_S_LISTEN && ntohs(static_cast<uint16_t>(tcp.tcpsi_ini.insi_lport)) == port) return pid;
    }
  }
  return 0;
#else

  // Search socket inode in /proc/net/tcp and /proc/net/tcp6
  std::string hex_port;
  {
    std::stringstream ss;
    ss << std::uppercase << std::hex << port;
    hex_port = ss.str();
    while (hex_port.size() < 4) hex_port = "0" + hex_port;
  }

  std::vector<std::string> socket_inodes;
  for (const char* netfile : {"/proc/net/tcp", "/proc/net/tcp6"}) {
    std::ifstream in(netfile);
    if (!in) continue;
    std::string line;
    // skip header
    std::getline(in, line);
    while (std::getline(in, line)) {
      std::istringstream iss(line);
      std::string sl, local_addr, rem_addr, st, tx_rx, tr, retr, uid, timeout, inode;
      if (iss >> sl >> local_addr >> rem_addr >> st >> tx_rx >> tr >> retr >> uid >> timeout >> inode) {
        if (st == "0A" && local_addr.ends_with(":" + hex_port)) {
          socket_inodes.push_back(inode);
        }
      }
    }
  }

  if (!socket_inodes.empty()) {
    DIR* proc = opendir("/proc");
    if (proc) {
      dirent* entry;
      while ((entry = readdir(proc)) != nullptr) {
        if (entry->d_type == DT_DIR && std::isdigit(entry->d_name[0])) {
          int pid = std::atoi(entry->d_name);
          std::string fd_dir = std::string("/proc/") + entry->d_name + "/fd";
          DIR* fddir = opendir(fd_dir.c_str());
          if (fddir) {
            dirent* fdentry;
            while ((fdentry = readdir(fddir)) != nullptr) {
              std::string linkpath = fd_dir + "/" + fdentry->d_name;
              std::array<char, 256> buf{};
              ssize_t len = readlink(linkpath.c_str(), buf.data(), buf.size() - 1);
              if (len > 0) {
                buf[static_cast<std::size_t>(len)] = '\0';
                std::string target(buf.data());
                for (const auto& inode : socket_inodes) {
                  if (target == "socket:[" + inode + "]") {
                    closedir(fddir);
                    closedir(proc);
                    return pid;
                  }
                }
              }
            }
            closedir(fddir);
          }
        }
      }
      closedir(proc);
    }
  }

  // Fallback using fuser
  auto res = ProcessRunner::run_sync({"fuser", std::to_string(port) + "/tcp"});
  if (res.exit_code == 0 && !res.stdout_text.empty()) {
    std::istringstream iss(res.stdout_text);
    int pid = 0;
    if (iss >> pid && pid > 0) return pid;
  }

  return 0;
#endif
}

// A user unit of ours only: one whose main process is `ours`, the process a record of ours (in our own runtime dir,
// a sandbox's in a test) names. A unit of the same name that is anyone else's (the owner's own Paperboat sessions,
// when a test or a worker runs this) is never stopped: never a blanket `systemctl --user stop`.
bool StationManager::stop_user_service(const std::string& unit_name, int ours) {
  if (unit_name.empty() || ours <= 0) return false;
  const auto main =
      ProcessRunner::run_sync({"systemctl", "--user", "show", "--property=MainPID", "--value", unit_name});
  std::string pid = main.stdout_text;
  while (!pid.empty() && std::isspace(static_cast<unsigned char>(pid.back()))) pid.pop_back();
  if (!main.ok() || pid != std::to_string(ours)) return false;
  ProcessRunner::run_sync({"systemctl", "--user", "stop", unit_name});
  ProcessRunner::run_sync({"systemctl", "--user", "reset-failed", unit_name});
  return true;
}

// The process a record of ours (a station's, a page server's) says holds `port`; 0 when none does.
static int recorded_pid(int port);

// When a process started (Linux: /proc/<pid>/stat field 22, clock ticks since boot); 0 where unknown. A record keeps
// it, so a PID reused by another process after ours died is never taken for ours.
static long long process_start(int pid) {
#ifdef __linux__
  std::ifstream in("/proc/" + std::to_string(pid) + "/stat");
  const std::string stat((std::istreambuf_iterator<char>(in)), {});
  const auto end = stat.rfind(')');  // the name in (...) may hold spaces: count the fields after it, from field 3
  if (end == std::string::npos) return 0;
  std::istringstream fields(stat.substr(end + 1));
  std::string field;
  for (int i = 3; i <= 22 && fields >> field; ++i)
    if (i == 22) return std::strtoll(field.c_str(), nullptr, 10);
#endif
  (void)pid;
  return 0;
}

// Only what is ours goes (#177): the process a record of ours names, when it is the one on the port. Another
// program on the port (another app's server) is never stopped: false, and the port stays in use.
bool StationManager::free_port(int port, int timeout_ms) {
  if (!is_port_listening(port)) return true;

  // a unit running a process of ours: stopped as a unit (else systemd restarts it); anyone else's unit is left alone
  const int pid = recorded_pid(port);
  if (stop_user_service("paperboat-station-" + std::to_string(port) + ".service", pid) ||
      (port == 30471 && stop_user_service("paperboat-web.service", pid))) {
    if (!is_port_listening(port)) return true;
  }

  const int holder = find_pid_by_port(port);
  if (pid <= 0 || (holder > 0 && holder != pid)) return false;
  ProcessRunner::kill_pid(pid, SIGTERM, timeout_ms / 2);

  auto start = std::chrono::steady_clock::now();
  while (is_port_listening(port)) {
    auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - start);
    if (elapsed.count() >= timeout_ms) {
      ProcessRunner::kill_pid(pid, SIGKILL, 200);
      return !is_port_listening(port);
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
  }
  return true;
}

fs::path StationManager::runtime_dir() { return platform::runtime_dir(); }

// shortcut: the beta's fixed registry, kept for one release so a beta and an older Julix still meet
// this one there (read, and each station record mirrored); drop it the release after.
fs::path StationManager::legacy_dir = platform::shared_tmp_dir() / "paperboat-runtime";

// The legacy dir wanted: not with a runtime dir of one's own (a test run's), nor when it is the runtime dir.
static std::optional<fs::path> legacy_path() {
  const char* own = std::getenv("PAPERBOAT_RUNTIME_DIR");
  if ((own && *own) || StationManager::legacy_dir == StationManager::runtime_dir()) return std::nullopt;
  return StationManager::legacy_dir;
}

// A dir only this user can change: a real dir (lstat: not a link), ours, not group- or other-writable.
// One of ours that is (a beta's under umask 0002: 0775) is tightened to 0755 through an fd that can't
// be a link. Another user's /tmp/paperboat-runtime (whoever ran a beta first) is skipped whole: in it,
// entries can be planted, linked and swapped under us.
static bool trusted_dir(const fs::path& dir) {
#ifdef _WIN32
  return fs::is_directory(dir);  // in the user's own temp dir
#else
  struct stat st{};
  if (::lstat(dir.c_str(), &st) != 0 || !S_ISDIR(st.st_mode) || st.st_uid != getuid()) return false;
  if ((st.st_mode & 022) == 0) return true;
  const int fd = ::open(dir.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return false;
  const bool ok = ::fstat(fd, &st) == 0 && S_ISDIR(st.st_mode) && st.st_uid == getuid() &&
                  ::fchmod(fd, (st.st_mode & 0777) & ~mode_t{022}) == 0;
  ::close(fd);
  return ok;
#endif
}

// The legacy dir in use: wanted, and trusted.
static std::optional<fs::path> legacy() {
  const auto l = legacy_path();
  return l && trusted_dir(*l) ? l : std::nullopt;
}

std::vector<fs::path> StationManager::registry_dirs() {
  std::vector<fs::path> dirs{runtime_dir()};
  if (const auto l = legacy()) dirs.push_back(*l);
  return dirs;
}

// A record's text, when it is a regular file of this user's: opened without following a link and its
// owner checked on the open file, so nothing can be swapped in between. False: not ours, or unreadable.
static bool read_record(const fs::path& path, std::string& text) {
#ifdef _WIN32
  std::ifstream in(path, std::ios::binary);
  if (!in) return false;
  text.assign(std::istreambuf_iterator<char>(in), {});
  return true;
#else
  const int fd = ::open(path.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return false;
  struct stat st{};
  bool ok = ::fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_uid == getuid();
  text.clear();
  char buf[4096];
  for (ssize_t n; ok && (n = ::read(fd, buf, sizeof buf)) != 0;) {
    if (n < 0) ok = false;
    else text.append(buf, static_cast<std::size_t>(n));
  }
  ::close(fd);
  return ok;
#endif
}

// A record written whole, then renamed into place: a reader never sees half of it. The temp file is
// new (O_EXCL, never a link followed), 0600 from the start, and named for this process.
static void write_record(const fs::path& path, const std::string& text) {
  std::error_code ec;
  const fs::path tmp = path.string() + "." + std::to_string(platform::current_pid()) + ".tmp";
#ifdef _WIN32
  {
    std::ofstream out(tmp, std::ios::binary);
    if (!out) return;
    out << text;
  }
#else
  const int fd = ::open(tmp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0) return;
  bool ok = true;
  for (std::size_t at = 0; ok && at < text.size();) {
    const ssize_t n = ::write(fd, text.data() + at, text.size() - at);
    if (n <= 0) ok = false;
    else at += static_cast<std::size_t>(n);
  }
  if (::close(fd) != 0 || !ok) {
    fs::remove(tmp, ec);
    return;
  }
#endif
  fs::rename(tmp, path, ec);
  if (ec) fs::remove(tmp, ec);
}

// The runtime dir, made if missing: the user's alone (0700), as paperboatd makes it.
static fs::path made_runtime_dir() {
  std::error_code ec;
  const fs::path dir = StationManager::runtime_dir();
  if (fs::create_directories(dir, ec)) fs::permissions(dir, fs::perms::owner_all, ec);
  return dir;
}

static int recorded_pid(int port) {
  for (const auto& dir : StationManager::registry_dirs()) {
    std::string text;
    if (!read_record(dir / ("station-" + std::to_string(port) + ".json"), text)) continue;
    const json doc = json::parse(text, nullptr, false);
    const auto number = [&](const char* key) {
      return doc.is_object() && doc.contains(key) && doc[key].is_number_integer() ? doc[key].get<int>() : 0;
    };
    const int pid = number("pid");
    if (number("port") != port || pid <= 0 || !ProcessRunner::is_alive(pid)) continue;
    // a record that knows when its process started: the PID must still be that process, not a reuse of it
    const long long started =
        doc.contains("pid_start") && doc["pid_start"].is_number_integer() ? doc["pid_start"].get<long long>() : 0;
    if (started == 0 || process_start(pid) == started) return pid;
  }
  return 0;
}

fs::path StationManager::runtime_record_path(int port) {
  return runtime_dir() / ("station-" + std::to_string(port) + ".json");
}

void StationManager::register_running_station(const RunningStation& station) {
  made_runtime_dir();
  const auto p = runtime_record_path(station.port);

  json doc = {{"port", station.port},
              {"pid", station.pid},
              {"engine", station.engine},
              {"domain", station.domain},
              {"cwd", station.cwd.string()},
              {"station_dir", station.station_dir.string()},
              {"executable", station.executable},
              {"ws_url", local_ws(station.ws_url) ? station.ws_url : ws_url(station.port)},
              {"started_at", station.started_at > 0 ? station.started_at : current_timestamp()}};
  if (station.page) doc["page"] = true;
  if (const long long started = process_start(station.pid)) doc["pid_start"] = started;

  const std::string text = doc.dump(2) + '\n';
  write_record(p, text);
  // the mirror an older Julix (and a beta) reads: into the legacy dir only when it is trusted
  if (const auto l = legacy_path()) {
#ifdef _WIN32
    std::error_code ec;
    fs::create_directory(*l, ec);
#else
    ::mkdir(l->c_str(), 0755);  // as a beta makes it, and never group-writable whatever the umask
#endif
    if (trusted_dir(*l)) write_record(*l / p.filename(), text);
  }
}

void StationManager::unregister_running_station(int port) {
  std::error_code ec;
  const fs::path p = runtime_record_path(port);
  fs::remove(p, ec);
  if (const auto l = legacy()) fs::remove(*l / p.filename(), ec);
}

std::vector<RunningStation> StationManager::list_running_stations() {
  std::vector<RunningStation> result;
  std::vector<int> found_ports;
  for (const auto& rdir : registry_dirs()) {
    if (!fs::is_directory(rdir)) continue;
    std::error_code ec;
    for (const auto& entry : fs::directory_iterator(rdir, ec)) {
      if (entry.is_symlink() || !entry.is_regular_file()) continue;  // a record is never a link
      const auto path = entry.path();
      if (!path.filename().string().starts_with("station-") || path.extension() != ".json") continue;
      std::string text;
      if (!read_record(path, text)) continue;  // not ours: neither read nor pruned

      try {
        auto doc = json::parse(text);
        int port = doc.value("port", 0);
        int pid = doc.value("pid", 0);
        if (std::ranges::find(found_ports, port) != found_ports.end()) continue;  // its legacy mirror

        if (doc.value("page", false)) {  // a page's server (serve_files): no station; its process prunes it
          if (pid <= 0 || !ProcessRunner::is_alive(pid)) {
            std::error_code rm_ec;
            fs::remove(path, rm_ec);
          }
          continue;
        }
        if (port <= 0 || pid <= 0 || !ProcessRunner::is_alive(pid) || !is_port_listening(port)) {
          // Prune stale file
          std::error_code rm_ec;
          fs::remove(path, rm_ec);
          continue;
        }

        RunningStation b;
        b.port = port;
        b.pid = pid;
        b.engine = doc.value("engine", "");
        b.domain = doc.value("domain", "");
        b.cwd = doc.value("cwd", "");
        b.station_dir = doc.value("station_dir", "");
        b.executable = doc.value("executable", "");
        b.ws_url = doc.value("ws_url", ws_url(port));
        if (!local_ws(b.ws_url)) continue;  // not on this machine: never connected to
        b.started_at = doc.value("started_at", int64_t{0});

        result.push_back(std::move(b));
        found_ports.push_back(port);
      } catch (...) {
        std::error_code rm_ec;
        fs::remove(path, rm_ec);
      }
    }
  }

  // Fallback probe for the station ports: the examples (51301..51310), then the next free numbers. Only in the
  // user's own session: with a runtime dir of its own (a sandbox's, a test's) what listens there is someone else's (#301).
  const char* own_dir = std::getenv("PAPERBOAT_RUNTIME_DIR");
  const bool probe = !own_dir || !*own_dir;
  for (int p = 51301; probe && p <= 51335; ++p) {
    if (std::ranges::find(found_ports, p) != found_ports.end()) continue;
    if (is_port_listening(p)) {
      int pid = find_pid_by_port(p);
      if (pid > 0) {
        std::string cmd = ProcessRunner::read_cmdline(pid);
        RunningStation b;
        b.port = p;
        b.pid = pid;
        b.ws_url = ws_url(p);
        b.executable = cmd;

        // The first name found in the command line wins, so the order matters.
        static constexpr std::pair<std::string_view, std::string_view> known[] = {
            {"cart-pole", "paperboat/cart-pole-cpp"},
            {"parts", "paperboat/parts-cpp"},
            {"double-pendulum", "paperboat/double-pendulum-cpp"},
            {"mass-spring", "python"},
            {"runner", "python"},
            {"animation", "python"},
            {"chain", "python"},
            {"supply", "python"},
            {"parametric", "python"},
        };
        b.domain = "unknown";
        b.engine = "paperboat";
        for (const auto& [domain, engine] : known) {
          if (cmd.find(domain) != std::string::npos) {
            b.domain = domain;
            b.engine = engine;
            break;
          }
        }

        result.push_back(std::move(b));
      }
    }
  }

  std::ranges::sort(result, [](const RunningStation& a, const RunningStation& b) { return a.port < b.port; });
  return result;
}

namespace {
int64_t now_ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch())
      .count();
}
constexpr int64_t kFailedKeptMs = 60'000;  // a failed start stays this long for a wait screen to read

// A failure in one line a wait screen can show: the compiler's first "error:" line, else the last
// line said; at most 300 characters. The whole output stays in the log.
std::string headline(const std::string& text) {
  std::istringstream in(text);
  std::string line, first_error, last;
  while (std::getline(in, line)) {
    if (line.find_first_not_of(" \t\r") == std::string::npos) continue;
    if (first_error.empty() && line.find("error:") != std::string::npos) first_error = line;
    last = line;
  }
  std::string out = first_error.empty() ? last : first_error;
  if (const auto start = out.find_first_not_of(" \t"); start != std::string::npos) out.erase(0, start);
  return out.size() > 300 ? out.substr(0, 297) + "…" : out;
}
}  // namespace

fs::path StationManager::start_record_path(int pid) {
  return runtime_dir() / ("starting-" + std::to_string(pid) + ".json");
}

void StationManager::write_start_record(StartingStation& b) {
  std::error_code ec;
  made_runtime_dir();
  b.updated_at_ms = now_ms();
  if (b.started_at_ms ==
      0) {  // a new start: it replaces what earlier ones on its port left (a failure kept for its Install)
    b.started_at_ms = b.updated_at_ms;
    for (const auto& old : list_starting_stations())
      if (old.port == b.port && old.pid != b.pid) remove_start_record(old.pid);
  }
  json doc = {{"name", b.name},
              {"dir", b.dir.string()},
              {"port", b.port},
              {"pid", b.pid},
              {"state", b.state},
              {"stage", b.stage},
              {"started_at_ms", b.started_at_ms},
              {"updated_at_ms", b.updated_at_ms}};
  if (!b.error.empty()) doc["error"] = b.error;
  if (!b.missing.empty()) doc["missing"] = b.missing;
  // Written whole, then renamed into place: a reader never sees half a record.
  const fs::path path = start_record_path(b.pid);
  const fs::path tmp = path.string() + ".tmp";
  {
    std::ofstream out(tmp);
    if (!out) return;
    out << doc.dump() << '\n';
  }
  fs::rename(tmp, path, ec);
}

void StationManager::remove_start_record(int pid) {
  std::error_code ec;
  fs::remove(start_record_path(pid), ec);
}

std::vector<StartingStation> StationManager::list_starting_stations() {
  std::vector<StartingStation> out;
  const int64_t now = now_ms();
  for (const auto& rdir : registry_dirs()) {
    std::error_code ec;
    for (const auto& entry : fs::directory_iterator(rdir, ec)) {
      const auto path = entry.path();
      const std::string file = path.filename().string();
      if (!file.starts_with("starting-") || path.extension() != ".json" || entry.is_symlink()) continue;
      std::string text;
      if (!read_record(path, text)) continue;  // not ours: neither read nor pruned
      StartingStation b;
      try {
        const json doc = json::parse(text);
        b.name = doc.value("name", "");
        b.dir = doc.value("dir", "");
        b.port = doc.value("port", 0);
        b.pid = doc.value("pid", 0);
        b.state = doc.value("state", "");
        b.stage = doc.value("stage", "");
        b.started_at_ms = doc.value("started_at_ms", int64_t{0});
        b.updated_at_ms = doc.value("updated_at_ms", int64_t{0});
        b.error = doc.value("error", "");
        b.missing = doc.value("missing", std::vector<std::string>{});
      } catch (...) {
        b.pid = 0;  // unreadable: pruned below
      }
      // A failed start is kept a minute (its process has usually exited); any other dies with its process.
      // One that failed for toolkits it needs stays until a later start on its port replaces it (write_start_record):
      // the wait screen offers to install them, and the install route reads them from it, however long that takes.
      const bool stale = b.state == "failed" ? b.missing.empty() && now - b.updated_at_ms > kFailedKeptMs
                                             : (b.pid <= 0 || !ProcessRunner::is_alive(b.pid));
      if (stale) {
        std::error_code rm;
        fs::remove(path, rm);
        continue;
      }
      out.push_back(std::move(b));
    }
  }
  std::ranges::sort(out, [](const StartingStation& a, const StartingStation& b) {
    return std::tie(a.started_at_ms, a.updated_at_ms) < std::tie(b.started_at_ms, b.updated_at_ms);
  });
  return out;
}

std::string StationManager::status_json(std::string_view filter) {
  const auto matches = [&](std::string_view name, int port) {
    return filter.empty() || filter == name || filter == std::to_string(port);
  };
  json list = json::array();
  const auto running = list_running_stations();
  const int64_t now = now_ms();
  const auto starting = list_starting_stations();  // oldest first
  for (std::size_t i = 0; i < starting.size(); ++i) {
    const auto& b = starting[i];
    // A later start on the same port replaces this one (a retry after a failure, say).
    if (std::any_of(starting.begin() + static_cast<std::ptrdiff_t>(i) + 1, starting.end(),
                    [&](const StartingStation& later) { return later.port == b.port; }))
      continue;
    // Once the station serves, it is running: its own record says so, below.
    if (b.state != "failed" && std::ranges::any_of(running, [&](const RunningStation& r) { return r.port == b.port; }))
      continue;
    if (!matches(b.name, b.port)) continue;
    json one = {{"name", b.name},
                {"state", b.state},
                {"stage", b.stage},
                {"port", b.port},
                {"pid", b.pid},
                {"dir", b.dir.string()},
                {"elapsed", std::round(static_cast<double>(now - b.started_at_ms) / 100.0) / 10.0}};
    if (!b.error.empty()) one["error"] = b.error;
    if (!b.missing.empty()) one["missing"] = b.missing;
    list.push_back(std::move(one));
  }
  const int64_t now_s = now / 1000;
  for (const auto& r : running) {
    const std::string name = r.domain.empty() ? r.engine : r.domain;
    // Asked for by the name its start used (its folder), or by its own.
    if (!matches(name, r.port) && !matches(r.station_dir.filename().string(), r.port)) continue;
    json one = {{"name", name},
                {"state", "running"},
                {"port", r.port},
                {"pid", r.pid},
                {"url", r.ws_url.empty() ? ws_url(r.port) : r.ws_url}};
    if (r.started_at > 0) one["elapsed"] = static_cast<double>(now_s - r.started_at);
    list.push_back(std::move(one));
  }
  return json{{"stations", list}}.dump();
}

bool StationManager::needs_rebuild(const fs::path& station_dir, const fs::path& build_dir) {
  const fs::path bdir = build_dir.empty() ? examples::build_dir(station_dir) : build_dir;
  const fs::path stamp_file = bdir / ".paperboat-build.stamp";

  if (!fs::exists(bdir / "CMakeCache.txt") || !fs::is_regular_file(stamp_file)) {
    return true;
  }

  const fs::path bin = built_binary(bdir);
  if (bin.empty()) return true;
  std::error_code ec;
  const auto bin_time = fs::last_write_time(bin, ec);

  auto stamp_time = fs::last_write_time(stamp_file, ec);
  if (stamp_time > bin_time) stamp_time = bin_time;

  // Scan sources for changes
  auto check_newer = [&](const fs::path& p) {
    if (fs::exists(p) && fs::last_write_time(p, ec) > stamp_time) return true;
    return false;
  };

  if (check_newer(station_dir / "CMakeLists.txt")) return true;
  if (check_newer(station_dir / "descriptor.toml")) return true;
  if (check_newer(station_dir / "station.toml")) return true;

  for (const auto& entry : fs::recursive_directory_iterator(station_dir, ec)) {
    if (!entry.is_regular_file()) continue;
    const auto& p = entry.path();
    const auto rel = p.lexically_relative(station_dir);
    if (!rel.empty() && *rel.begin() == "build") continue;
    auto ext = p.extension().string();
    if (ext == ".cpp" || ext == ".hpp" || ext == ".h" || ext == ".toml") {
      if (fs::last_write_time(p, ec) > stamp_time) return true;
    }
  }

  return false;
}

fs::path StationManager::scratchpad_binary(const fs::path& root) {
  if (!root.empty()) {
    if (auto b = built_binary(root / "engine" / "build" / "scratchpad"); !b.empty()) return b;
  }
  std::error_code ec;
  if (const fs::path exe = platform::exe_path(); !exe.empty()) {
    const fs::path installed = exe.parent_path() /
#ifdef _WIN32
                               "paperboat-scratchpad.exe";
#else
                               "paperboat-scratchpad";
#endif
    if (fs::is_regular_file(installed, ec)) return installed;
  }
  return {};
}

bool StationManager::ensure_built(const fs::path& station_dir, bool clean, bool verbose, std::string* error_msg,
                                  double* elapsed_seconds,
                                  const std::function<void(std::string_view stage)>& on_stage) {
  auto start_time = std::chrono::steady_clock::now();
  const auto stage = [&](std::string_view what) {
    if (on_stage) on_stage(what);
  };
  // One build at a time: a toolkit install may be rebuilding the same folder (and vice versa).
  const auto build_guard = toolkit::lock_build();
  fs::path root = toolkit::find_repo_root(station_dir);
  if (root.empty()) {
    root = toolkit::find_repo_root();
  }

  if (station_dir.filename() == "scratchpad" && !root.empty() &&
      fs::is_regular_file(root / "engine" / "CMakeLists.txt")) {
    const fs::path engine_build = root / "engine" / "build";
    const fs::path bin = scratchpad_binary(root);
    std::error_code ec;
    bool needs_build = clean || bin.empty();
    if (!needs_build) {
      const auto bin_time = fs::last_write_time(bin, ec);
      for (const auto& entry : fs::recursive_directory_iterator(station_dir, ec)) {
        if (entry.is_regular_file() && fs::last_write_time(entry.path(), ec) > bin_time) {
          needs_build = true;
          break;
        }
      }
    }
    if (!needs_build) {
      if (verbose) std::cout << "[build] scratchpad up to date (skipped)" << std::endl;
      if (elapsed_seconds) *elapsed_seconds = seconds_since(start_time);
      return true;
    }
    if (verbose) std::cout << "[build] building paperboat-scratchpad…" << std::endl;
    stage("compile");
    // --config: a multi-config generator (Visual Studio) would build Debug; single-config ones ignore it.
    auto res = ProcessRunner::run_sync({platform::cmake_command(engine_build), "--build", engine_build.string(),
                                        "--target", "paperboat-scratchpad", "--config", "Release"});
    if (!res.ok()) {
      if (error_msg) *error_msg = cmake_failure(res);
      return false;
    }
    if (elapsed_seconds) *elapsed_seconds = seconds_since(start_time);
    return true;
  }

  // an example's build is the user's, out of its folder: an example is read-only (paperboat#75)
  const fs::path build_dir = examples::build_dir(station_dir);
  std::error_code ec;
  if (build_dir.parent_path() != station_dir) fs::create_directories(build_dir.parent_path(), ec);

  if (clean) {
#ifdef _WIN32
    if (is_junction(build_dir)) {  // empty the short folder it points to; keep the link
      const fs::path target = fs::canonical(build_dir, ec);
      if (!ec) {
        fs::remove_all(target, ec);
        fs::create_directories(target, ec);
      }
    } else
#endif
      fs::remove_all(build_dir, ec);
  }
#ifdef _WIN32
  const fs::path cmake_dir = cmake_build_dir(station_dir, build_dir);
#else
  const fs::path& cmake_dir = build_dir;
#endif

  if (!needs_rebuild(station_dir, build_dir)) {
    if (verbose) std::cout << "[build] up to date (skipped)" << std::endl;
    if (elapsed_seconds) *elapsed_seconds = seconds_since(start_time);
    return true;
  }

  if (!fs::exists(build_dir / "CMakeCache.txt")) {
    if (verbose) std::cout << "[build] configuring with cmake…" << std::endl;
    stage("configure");
    std::vector<std::string> config_cmd = {platform::cmake_command(cmake_dir), "-S", station_dir.string(), "-B",
                                           cmake_dir.string()};
#ifndef _WIN32
    // Ninja when it is there, as the toolkit plugins build: faster, and a machine may have it and no make.
    if (ProcessRunner::run_sync({"ninja", "--version"}).ok()) config_cmd.push_back("-GNinja");
#endif
#ifdef _WIN32
    // Visual Studio puts a program under build/Release/; station.toml's `run` names build/<program>, as
    // on Linux. The per-configuration variable takes no configuration folder: the program lands there.
    config_cmd.push_back("-DCMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE=" + cmake_dir.string());
#endif
    if (!root.empty() && fs::is_regular_file(root / "engine" / "CMakeLists.txt")) {
      config_cmd.push_back("-DPAPERBOAT_ENGINE_DIR=" + (root / "engine").string());
    } else if (const fs::path sdk = sdk_dir(); !sdk.empty()) {
      // An installed package: build against its SDK (pb#177), which is a Release build.
      config_cmd.push_back("-DPaperboat_DIR=" + sdk.string());
      config_cmd.push_back("-DCMAKE_BUILD_TYPE=Release");
    }
    auto config_res = ProcessRunner::run_sync(config_cmd);
    if (!config_res.ok()) {
      if (error_msg) *error_msg = "cmake configure failed: " + cmake_failure(config_res);
      return false;
    }
  }

  if (verbose) std::cout << "[build] compiling station…" << std::endl;
  stage("compile");
  auto build_res = ProcessRunner::run_sync(
      {platform::cmake_command(cmake_dir), "--build", cmake_dir.string(), "--config", "Release"});
  if (!build_res.ok()) {
    if (error_msg) *error_msg = "cmake build failed: " + cmake_failure(build_res);
    return false;
  }

  // Update stamp file
  {
    std::ofstream stamp(build_dir / ".paperboat-build.stamp");
    stamp << current_timestamp() << '\n';
  }

  if (elapsed_seconds) *elapsed_seconds = seconds_since(start_time);
  return true;
}

namespace {

#ifdef _WIN32
constexpr char kPathSep = ';';
#else
constexpr char kPathSep = ':';
#endif

// A virtualenv's interpreter in `dir`/.venv, or empty.
fs::path venv_python(const fs::path& dir) {
  if (dir.empty()) return {};
#ifdef _WIN32
  const fs::path py = dir / ".venv" / "Scripts" / "python.exe";
#else
  const fs::path py = dir / ".venv" / "bin" / "python3";
#endif
  std::error_code ec;
  return fs::is_regular_file(py, ec) ? py : fs::path{};
}

// The interpreter to run when nothing names one: python3, or on Windows python when there is no
// python3.exe on PATH (the python.org installer makes only python.exe and py.exe).
std::string default_python() {
#ifdef _WIN32
  if (const char* path = std::getenv("PATH")) {
    std::stringstream dirs(path);
    std::error_code ec;
    for (std::string dir; std::getline(dirs, dir, kPathSep);) {
      if (!dir.empty() && fs::is_regular_file(fs::path(dir) / "python3.exe", ec)) return "python3";
    }
  }
  return "python";
#else
  return "python3";
#endif
}

}  // namespace

std::vector<std::pair<std::string, std::string>> StationManager::julia_env(const fs::path& dir) {
  return isolated_julia_env(dir);
}

fs::path StationManager::python_package_dir(const fs::path& root) {
  std::error_code ec;
  if (!root.empty() && fs::is_regular_file(root / "python" / "paperboat" / "__init__.py", ec)) return root / "python";
  if (const fs::path exe = platform::exe_path(); !exe.empty()) {
    const fs::path dir = exe.parent_path().parent_path() / "lib" / "paperboat" / "python";
    if (fs::is_regular_file(dir / "paperboat" / "__init__.py", ec)) return dir;
  }
  return {};
}

StationManager::PythonEnv StationManager::prepare_python_env(const fs::path& repo_root, const fs::path& station_dir) {
  PythonEnv env;
  const fs::path root = repo_root.empty() ? toolkit::find_repo_root(station_dir) : repo_root;

  // 1. The interpreter: the station's venv, $PAPERBOAT_PYTHON, the checkout's venv, python3.
  if (fs::path py = venv_python(station_dir); !py.empty()) {
    env.python_bin = py;
  } else if (const char* named = std::getenv("PAPERBOAT_PYTHON"); named && *named) {
    if (fs::path path(named); path.has_parent_path() && !fs::is_regular_file(path)) {
      std::cerr << "warning: PAPERBOAT_PYTHON=" << named << " is not a file; using python3\n";
      env.python_bin = default_python();
    } else {
      env.python_bin = named;
    }
  } else if (fs::path root_py = venv_python(root); !root_py.empty()) {
    env.python_bin = root_py;
  } else {
    env.python_bin = default_python();
  }

  // 2. `import paperboat`: the checkout's python/, or the package's lib/paperboat/python (pb#223),
  //    and nothing else: the host's PYTHONPATH and PYTHONHOME never reach a station (#322; Python
  //    reads an empty one as unset).
  const fs::path py_dir = python_package_dir(root);
  env.env.emplace_back("PYTHONPATH", py_dir.string());
  env.env.emplace_back("PYTHONHOME", "");

  env.env.emplace_back("no_proxy", "localhost,127.0.0.1");
  env.env.emplace_back("NO_PROXY", "localhost,127.0.0.1");
  env.env.emplace_back("PYTHONUNBUFFERED", "1");  // log lines reach `paperboat run` as they are printed

  // 3. A checkout builds its C++ Python bindings (_engine*.so / .pyd) in place when missing or stale.
  //    A package ships them built.
  if (!root.empty() && py_dir == root / "python" && fs::is_regular_file(root / "python" / "CMakeLists.txt")) {
    bool need_bindings_build = false;
    bool has_so = false;
    std::error_code ec;

    // Check python/paperboat/ for _engine*.so
    fs::path pkg_dir = root / "python" / "paperboat";
    std::filesystem::file_time_type so_time;
    if (fs::is_directory(pkg_dir)) {
      for (const auto& entry : fs::directory_iterator(pkg_dir, ec)) {
        auto fn = entry.path().filename().string();
        if (fn.starts_with("_engine") && (fn.ends_with(".so") || fn.ends_with(".pyd"))) {
          has_so = true;
          so_time = fs::last_write_time(entry.path(), ec);
          break;
        }
      }
    }

    if (!has_so) {
      need_bindings_build = true;
    } else {
      // Check if python/src/engine.cpp or core/toolkit headers are newer than .so
      for (const auto& entry : fs::recursive_directory_iterator(root / "python" / "src", ec)) {
        if (entry.is_regular_file() && fs::last_write_time(entry.path(), ec) > so_time) {
          need_bindings_build = true;
          break;
        }
      }
    }

    if (need_bindings_build) {
      fs::path py_build = root / "python" / "build";
      ProcessRunner::run_sync(
          {platform::cmake_command(py_build), "-S", (root / "python").string(), "-B", py_build.string()});
      ProcessRunner::run_sync({platform::cmake_command(py_build), "--build", py_build.string(), "--config", "Release"});
    }
  }

  return env;
}

StationKind StationManager::detect_station_kind(const fs::path& path) {
  if (fs::is_regular_file(path)) {
    if (path.filename() == "server.py") return StationKind::Python;
    if (path.filename() == "CMakeLists.txt") return StationKind::Cpp;
  }
  if (fs::is_directory(path)) {
    if (fs::is_regular_file(path / "server.py")) return StationKind::Python;
    if (fs::is_regular_file(path / "server.jl")) return StationKind::Julia;
    if (fs::is_regular_file(path / "CMakeLists.txt")) return StationKind::Cpp;

    const auto btoml = path / "station.toml";
    if (fs::is_regular_file(btoml)) {
      try {
        auto tbl = toml::parse_file(btoml.string());
        std::string lang = tbl["station"]["language"].value_or(tbl["language"].value_or(""));
        if (lang == "python") return StationKind::Python;
        if (lang == "cpp") return StationKind::Cpp;
        if (lang == "julia") return StationKind::Julia;
        std::string eng = tbl["station"]["engine"].value_or(tbl["engine"].value_or(""));
        if (eng.find("python") != std::string::npos) return StationKind::Python;
        if (eng.find("cpp") != std::string::npos) return StationKind::Cpp;
      } catch (...) {
      }
    }
  }
  return StationKind::Unknown;
}

fs::path StationManager::user_stations_dir() {
  if (const fs::path home = platform::home_dir(); !home.empty()) {
    return home / ".paperboat" / "stations";
  }
  return fs::temp_directory_path() / "paperboat" / "stations";
}

fs::path StationManager::resolve_station_dir(const fs::path& path_or_domain) {
  auto is_valid_station_dir = [](const fs::path& p) {
    return fs::is_directory(p) &&
           (fs::is_regular_file(p / "descriptor.toml") || fs::is_regular_file(p / "station.toml") ||
            fs::is_regular_file(p / "server.py") || fs::is_regular_file(p / "CMakeLists.txt"));
  };

  if (path_or_domain.empty() || path_or_domain == ".") {
    return fs::current_path();
  }

  const fs::path p_check = fix_pkk_typo(path_or_domain);

  // Absolute: callers run tools from other folders (the packer runs in the repo root).
  if (fs::exists(p_check)) {
    if (is_valid_station_dir(p_check) || fs::is_regular_file(p_check)) return fs::absolute(p_check);
  }

  // The user's installed stations, a sibling folder, an installed toolkit's examples. Paperboat's examples are
  // paths: `paperboat example open` opens one where it is, `example copy` into the user's folder (paperboat#75).
  const fs::path root = toolkit::find_repo_root();
  const std::string name = p_check.string();
  const fs::path ub_dir = user_stations_dir();

  if (name == "scratchpad") {
    if (!root.empty() && fs::is_directory(root / "engine" / "scratchpad")) {
      return root / "engine" / "scratchpad";
    }
    if (const fs::path wb = scratchpad_binary(root); !wb.empty()) {
      return wb;
    }
  }

  std::vector<fs::path> candidates = {
      ub_dir / name,
      fs::current_path().parent_path() / name,
  };

  for (const auto& c : candidates) {
    if (is_valid_station_dir(c)) return c;
  }

  // Check matching directory in user_stations_dir with version prefix (e.g. name-0.1.0)
  std::error_code ec;
  if (fs::is_directory(ub_dir, ec)) {
    for (const auto& entry : fs::directory_iterator(ub_dir, ec)) {
      if (entry.is_directory() && entry.path().filename().string().starts_with(name + "-")) {
        if (is_valid_station_dir(entry.path())) return entry.path();
      }
    }
  }

  // An installed toolkit's examples (toolkit_examples): `ocv-01`, `ocv-1` and the full name find the same folder.
  std::string prefix = name;
  if (const auto dash = prefix.rfind('-'); dash != std::string::npos && dash + 2 == prefix.size() &&
                                           std::isdigit(static_cast<unsigned char>(prefix.back()))) {
    prefix.insert(dash + 1, "0");
  }
  for (const auto& dir : toolkit_examples(root)) {
    const std::string fn = dir.filename().string();
    if ((fn == prefix || fn.starts_with(prefix + "-") ||
         (fn.find(prefix) != std::string::npos && fn.find('-') != std::string::npos)) &&
        is_valid_station_dir(dir)) {
      return dir;
    }
  }

  return p_check;
}

std::vector<fs::path> StationManager::toolkit_examples(const fs::path& repo_root) {
  const fs::path root = repo_root.empty() ? toolkit::find_repo_root() : repo_root;
  std::vector<fs::path> out;
  if (root.empty()) return out;
  std::error_code ec;
  const auto add = [&](const fs::path& examples) {
    if (!fs::is_directory(examples, ec)) return;
    for (const auto& e : fs::directory_iterator(examples, ec)) {
      if (e.is_directory(ec) &&
          (fs::is_regular_file(e.path() / "station.toml", ec) || fs::is_regular_file(e.path() / "descriptor.toml", ec)))
        out.push_back(e.path());
    }
  };
  for (const auto& t : fs::directory_iterator(toolkit::toolkits_dir(root), ec)) add(t.path() / "examples");
  for (const auto& repo : fs::directory_iterator(root.parent_path(), ec)) {
    const std::string n = repo.path().filename().string();
    if (n.starts_with("simplicial-toolkit-") || n.starts_with("paperboat-toolkit-"))
      add(repo.path() / "examples");  // the old name: checkouts made before the rename
  }
  std::ranges::sort(out);
  return out;
}

int StationManager::run_station(const fs::path& path_or_domain, const StationRunOptions& opts) {
  fs::path target = fix_pkk_typo(path_or_domain.empty() ? fs::current_path() : path_or_domain);

  // If target does not exist as-is, check if matching archive (.pst / .paperboat-pkg) exists locally
  if (!fs::exists(target)) {
    std::string stem = target.filename().string();
    std::error_code ec;
    for (const auto& entry : fs::directory_iterator(fs::current_path(), ec)) {
      if (entry.is_regular_file()) {
        std::string fn = entry.path().filename().string();
        if ((fn == stem + ".pst" || fn == stem + ".paperboat-pkg" || fn.starts_with(stem + "-")) &&
            (fn.ends_with(".pst") || fn.ends_with(".paperboat-pkg"))) {
          target = entry.path();
          break;
        }
      }
    }
  }

  // Refused before its start record (below) is written: on a port asked for (the page server's start, a page waiting
  // on it), a failed record says why, kept a minute as any failed start's, so the page shows it instead of "retrying"
  // (QA B3). Then as any refusal: `error: …` on stderr, 1.
  const auto refused = [&](const std::string& message) {
    std::cerr << "error: " << message << '\n';
    if (opts.port > 0) {
      StartingStation r{.name = target.stem().string(),
                        .dir = target,
                        .port = opts.port,
                        .pid = platform::current_pid(),
                        .state = "failed",
                        .stage = "prepare",
                        .started_at_ms = 0,
                        .updated_at_ms = 0,
                        .error = message};
      write_start_record(r);
    }
    return 1;
  };

  // If target is an archive (.pst or .paperboat-pkg or .pkk), unpack it first to user_stations_dir
  const fs::path from_package = is_package(target) ? fs::absolute(target) : fs::path{};
  if (is_package(target)) {
    fs::path udir = user_stations_dir();
    std::error_code ec;
    fs::create_directories(udir, ec);
    std::string stem = target.stem().string();
    fs::path dest = udir / stem;
    std::cout << "==> Unpacking package " << target.filename().string() << " to " << dest.string() << "…\n";
    auto unpack_res = unpack_station(target, dest, /*verify=*/true, [](int files, int total, uint64_t bytes) {
      std::cout << "\r    " << files << "/" << total << " files, " << bytes / (1 << 20) << " MiB"
                << (files == total ? "\n" : "") << std::flush;
    });
    if (!unpack_res.ok && unpack_res.errors.size() == 1 && unpack_res.errors.front().starts_with("It runs an FMU"))
      return refused(unpack_res.errors.front());  // fmu_refusal, naming the package
    if (!unpack_res.ok) {
      std::string why = "failed to unpack package: ";
      for (const auto& err : unpack_res.errors) why += err + "; ";
      return refused(why);
    }
    target = unpack_res.destination_dir;
  }

  const fs::path dir = resolve_station_dir(target);
  const fs::path wb_bin = scratchpad_binary(toolkit::find_repo_root(dir));
  std::error_code wb_ec;
  const bool is_prebuilt_wb = !wb_bin.empty() && fs::is_regular_file(dir, wb_ec) && fs::equivalent(dir, wb_bin, wb_ec);
  if (!is_prebuilt_wb && !fs::is_directory(dir)) return refused("directory not found: " + path_or_domain.string());

  const StationKind kind = is_prebuilt_wb ? StationKind::Cpp : detect_station_kind(dir);
  if (kind == StationKind::Unknown)
    return refused("cannot detect station type (neither CMakeLists.txt nor server.py found) in " + dir.string());

  if (!opts.record.empty()) {
    std::error_code ec;
    std::filesystem::create_directories(opts.record, ec);
    if (ec) {
      std::cerr << "error: cannot create record directory " << opts.record << ": " << ec.message() << '\n';
      return 1;
    }
  }

  // Determine port
  int port = opts.port;
  StationManifest manifest = is_prebuilt_wb ? StationManifest{} : load_manifest(dir);
  if (port <= 0) {
    if (manifest.has_manifest && manifest.port > 0) {
      port = manifest.port;
    } else if (!is_prebuilt_wb) {
      const auto desc = dir / "descriptor.toml";
      if (fs::is_regular_file(desc)) {
        try {
          auto tbl = toml::parse_file(desc.string());
          if (auto p = tbl["port"].value<int>()) port = *p;
        } catch (...) {
        }
      }
    }
    if (port <= 0) port = 51301;
  }

  // Free port if already listening
  if (is_port_listening(port)) {
    std::cout << "[notice] port " << port << " is in use, stopping the station on it…\n";
    if (!free_port(port, 2000)) {
      std::cerr << "error: port " << port << " is in use by another program: choose another with --port\n";
      return 1;
    }
  }

  const std::string domain_name = is_prebuilt_wb ? "scratchpad" : dir.filename().string();
  // Flushed per line: when stdout is a pipe (the console, a log file) lines still come live.
  std::string last_error;  // the station's last `error: …` line: why it stopped, for the window waiting on it
  auto log_cb = [domain_name, &last_error](std::string_view stream, std::string_view line) {
    (stream == "stderr" ? std::cerr : std::cout) << "[" << domain_name << "] " << line << std::endl;
    if (line.starts_with("error: ")) last_error = line.substr(7);
  };

  // Where this start is, for `paperboat status` (pb#332): each stage as it begins, gone when this
  // process ends (the station has registered as running long before), a failure kept a minute.
  const bool building = kind == StationKind::Cpp && opts.build;
  StartingStation start{.name = domain_name,
                        .dir = dir,
                        .port = port,
                        .pid = platform::current_pid(),
                        .state = building ? "building" : "starting",
                        .stage = "prepare",
                        .started_at_ms = 0,
                        .updated_at_ms = 0,
                        .error = {}};
  write_start_record(start);
  struct Forget {
    int pid;
    bool keep = false;
    ~Forget() {
      if (!keep) remove_start_record(pid);
    }
  } forget{start.pid};
  const auto now_at = [&](std::string_view state, std::string_view stage) {
    start.state = state;
    start.stage = stage;
    write_start_record(start);
  };
  const auto failed = [&](const std::string& message) {
    if (!message.starts_with("build failed"))
      std::cerr << "error: " << message << '\n';  // a build failure printed its whole output already
    start.state = "failed";
    start.error = message;
    write_start_record(start);
    forget.keep = true;
    return 1;
  };

  // A station that runs an FMU (Articula's FMU path) has no module, and no other way to run (articula#186)
  if (kind == StationKind::Cpp && !is_prebuilt_wb)
    if (const auto why = fmu_refusal(dir, from_package); !why.empty()) return failed(why);

  // The optional toolkits it declares (toolkit_requirements.toml, its descriptor's imports): one not installed
  // fails here, named, before a build fails on it in CMake's output, and the page offers to install it. A C++ station
  // whose module links them from Paperboat's build image (paperboat#392) needs none installed: it starts from its module.
  std::string native_why;  // why a C++ station runs natively, not from its module (native_reason): its page says so
  if (!is_prebuilt_wb) {
    fs::path root = toolkit::find_repo_root(dir);
    if (root.empty()) root = toolkit::find_repo_root();
    for (const auto& t : toolkit::list_toolkits(root, dir)) {
      if (t.required && !t.installed) start.missing.push_back(t.name);
    }
    if (kind == StationKind::Cpp) native_why = native_reason(dir, manifest);
    const bool from_image = kind == StationKind::Cpp && native_why.empty() && dir.filename() != "scratchpad";
    if (from_image) start.missing.clear();
    if (!start.missing.empty()) {
      std::string names, commands;
      for (const auto& n : start.missing) {
        names += (names.empty() ? "" : n == start.missing.back() ? " and " : ", ") + n;
        commands += (commands.empty() ? "" : "; ") + ("simplicial toolkit install " + n);
      }
      return failed("needs the " + names + " toolkit" + (start.missing.size() > 1 ? "s" : "") + ", not installed (" +
                    commands + ")");
    }
  }

  if (kind == StationKind::Cpp) {
    // A C++ station runs in Paperboat's station host from its module (paperboat#301): nothing is compiled here, and
    // only a missing or stale module needs the build image, which links the optional toolkits it needs (paperboat#392).
    // The engine's own scratchpad (a checkout's) stays native, and so does a station with a reason (native_reason): an
    // optional toolkit the build image doesn't carry. It gets that reason (kNativeEnv), says it in its hello, and the
    // run notch shows it.
    const bool native = is_prebuilt_wb || dir.filename() == "scratchpad" || !native_why.empty();
    std::vector<std::string> args;
    fs::path run_cwd = dir;
    std::string shown;
    const auto in_host = [&]() -> std::optional<std::string> {
      now_at("building", "module");
      auto host = host_command(dir, manifest, opts.build, [&](std::string_view line) { log_cb("stderr", line); });
      if (!host.error.empty()) return host.error;
      args = std::move(host.command);
      return std::nullopt;
    };
    if (native) {
      if (opts.build && !is_prebuilt_wb) {
        std::string err;
        double elapsed = 0.0;
        if (!ensure_built(dir, opts.clean, opts.verbose, &err, &elapsed,
                          [&](std::string_view stage) { now_at("building", stage); })) {
          std::cerr << "error: build failed: " << err << '\n';
          return failed("build failed: " + headline(err));
        }
        if (opts.time_metrics) {
          std::cout << "[timing] build completed in " << elapsed << " s\n";
        }
      }
      // Locate binary in build/ (or use installed prebuilt scratchpad executable directly)
      const fs::path build = is_prebuilt_wb ? fs::path{} : examples::build_dir(dir);
      const fs::path run = manifest.run.empty() ? fs::path{} : fs::path(manifest.run).lexically_normal();
      const fs::path named =
          !run.empty() && *run.begin() == "build" ? build / run.lexically_relative("build") : dir / run;
      fs::path bin =
          is_prebuilt_wb
              ? wb_bin
              : (manifest.has_manifest && !run.empty() && fs::is_regular_file(named) ? named : built_binary(build));
      if (bin.empty() && dir.filename() == "scratchpad") {
        const fs::path root = toolkit::find_repo_root(dir);
        if (!root.empty()) bin = scratchpad_binary(root);
      }
      if (bin.empty())
        return failed("compiled binary not found in " + (is_prebuilt_wb ? dir / "build" : build).string());
      run_cwd = is_prebuilt_wb ? dir.parent_path() : dir;
      args = {bin.string()};
      shown = bin.filename().string();
    } else {
      if (const auto why = in_host()) return failed(*why);
      shown = "paperboat-station";
    }
    const auto with_options = [&] {
      args.insert(args.end(), {"--port", std::to_string(port)});
      if (opts.run) args.emplace_back("--run");
      if (!opts.psf_file.empty()) {
        args.emplace_back("--psf");
        args.emplace_back(opts.psf_file);
      }
      append_vars(args, opts);
    };
    with_options();

    std::cout << "paperboat running " << shown << " on " << ws_url(port) << std::endl;
    // Say we supervise: the station asks to be started again when it is rebuilt, instead of
    // spawning a replacement that our kill-on-close job would take down with us.
    std::vector<std::pair<std::string, std::string>> env = run_env(manifest, opts);
    env.emplace_back(core::kSupervisedEnv, "1");
    // who it is, the same through every start of this loop: a restart asked for keeps it, so its pages carry on (#395)
    env.emplace_back(core::kServerIdEnv, core::fresh_server_id());
    if (native && !native_why.empty()) {
      env.emplace_back(core::kNativeEnv, native_why);
      std::cout << native_why << std::endl;
    }
    now_at("starting", "waiting");
    for (;;) {
      const int code = ProcessRunner::run_stream(args, run_cwd, env, log_cb);
      if (code != core::kRestartExit) return code != 0 && !last_error.empty() ? failed(last_error) : code;
      std::cout << "restarting " << shown << "…" << std::endl;
      if (!native) {  // its module again: built now if it went stale meanwhile
        if (const auto why = in_host()) return failed(*why);
        with_options();
        now_at("starting", "waiting");
      }
    }
  } else {
    // A Julia or Python station: the engine serves it, the domain code runs in a runtime from
    // paperboatd (remote.cpp). `run` names the domain file, loaded there.
    if (manifest.run.empty() || !fs::is_regular_file(dir / manifest.run))
      return failed("the domain file (station.toml `run`) is missing in " + dir.string());
    std::vector<std::string> args = remote_command(dir);
    args.insert(args.end(), {"--port", std::to_string(port)});
    if (opts.run) args.emplace_back("--run");
    if (!opts.psf_file.empty()) {
      args.emplace_back("--psf");
      args.emplace_back(opts.psf_file);
    }
    append_vars(args, opts);
    std::vector<std::pair<std::string, std::string>> env = run_env(manifest, opts);
    env.emplace_back(core::kSupervisedEnv, "1");
    env.emplace_back(core::kServerIdEnv, core::fresh_server_id());  // the same through its restarts, as above
    std::cout << "paperboat running " << manifest.run << " (" << manifest.language << ") on " << ws_url(port)
              << std::endl;
    now_at("starting", "waiting");
    for (;;) {
      const int code = ProcessRunner::run_stream(args, dir, env, log_cb);
      // a runtime paperboatd can't give (no backend, a broken podman): said, not waited on forever (a stop says nothing)
      if (code != core::kRestartExit) return code != 0 && !last_error.empty() ? failed(last_error) : code;
      std::cout << "restarting " << manifest.run << "…" << std::endl;
    }
  }
}

bool StationManager::stop_station(const std::string& target, bool all) {
  auto list = list_running_stations();
  if (list.empty()) {
    std::cout << "No stations running.\n";
    return true;
  }

  bool any_stopped = false, held = false;
  for (const auto& b : list) {
    bool match = all;
    if (!all) {
      if (std::to_string(b.port) == target) match = true;
      else if (b.domain == target || b.engine == target || b.executable.find(target) != std::string::npos) match = true;
    }

    if (match) {
      std::cout << "Stopping station on port " << b.port << " (PID " << b.pid << ")…\n";
      if (!free_port(b.port, 2000)) {
        std::cerr << "error: port " << b.port << " is held by another program, not this station: left alone\n";
        held = true;
      }
      unregister_running_station(b.port);
      any_stopped = true;
    }
  }

  if (!all && !any_stopped) {
    // Try stopping as port directly even if not listed in registry
    try {
      int p = std::stoi(target);
      if (p > 0 && is_port_listening(p)) {
        std::cout << "Stopping process on port " << p << "…\n";
        if (free_port(p, 2000)) return true;
        std::cerr << "error: port " << p << " is held by another program, not a station of Paperboat's\n";
        return false;
      }
    } catch (...) {
    }
    std::cerr << "error: no running station matched \"" << target << "\"\n";
    return false;
  }

  return !held;
}

bool StationManager::restart_station(const std::string& target, const StationRunOptions& opts) {
  auto list = list_running_stations();
  RunningStation match;
  bool found = false;

  for (const auto& b : list) {
    if (std::to_string(b.port) == target || b.domain == target || b.executable.find(target) != std::string::npos) {
      match = b;
      found = true;
      break;
    }
  }

  fs::path station_dir;
  int port = 0;
  if (found) {
    station_dir = match.station_dir.empty()
                      ? (match.domain == "scratchpad" ? resolve_station_dir("scratchpad") : match.cwd)
                      : match.station_dir;
    port = match.port;
    std::cout << "Stopping station on port " << match.port << "…\n";
    free_port(match.port, 2000);
    unregister_running_station(match.port);
  } else {
    station_dir = resolve_station_dir(target);
    try {
      port = std::stoi(target);
    } catch (...) {
    }
  }

  std::error_code ec;
  const fs::path wb_bin = scratchpad_binary(toolkit::find_repo_root());
  const bool is_prebuilt_wb =
      !wb_bin.empty() && fs::is_regular_file(station_dir, ec) && fs::equivalent(station_dir, wb_bin, ec);
  if (!is_prebuilt_wb && !fs::is_directory(station_dir)) {
    std::cerr << "error: cannot locate station to restart for \"" << target << "\"\n";
    return false;
  }

  StationRunOptions run_opts = opts;
  if (port > 0 && run_opts.port <= 0) run_opts.port = port;
  return run_station(station_dir, run_opts) == 0;
}

bool StationManager::start_app(int port, const std::string& host, bool daemon, const fs::path& folder) {
  const fs::path root = toolkit::find_repo_root();
  // An installed paperboat (.tar.gz, .zip) has no checkout to run `npm run dev`
  // in: it serves the web app built into share/paperboat/web itself.
  if (root.empty() || !fs::is_regular_file(root / "apps" / "web" / "package.json")) {
    const fs::path exe = platform::exe_path();
    fs::path web = root.empty() ? fs::path{} : root / "web" / "dist";  // the page, built (npm run build)
    if (!fs::is_regular_file(web / "index.html")) web = exe.parent_path().parent_path() / "share" / "paperboat" / "web";
    if (!fs::is_regular_file(web / "index.html")) {
      std::cerr
          << "error: no web app here: run it from a Paperboat checkout (npm install), or install a release package\n";
      return false;
    }
    if (!free_port(port, 2000)) {
      std::cerr << "error: port " << port << " is in use by another program: choose another with --port\n";
      return false;
    }
    if (daemon) {
      const fs::path log_path = platform::runtime_dir() / "paperboat-web.log";
      std::vector<std::string> argv = {exe.string(), "web", "start", "--port", std::to_string(port), "--host", host};
      if (!folder.empty()) argv.insert(argv.end(), {"--folder", folder.string()});
      const int pid = ProcessRunner::run_detached(argv, web, {}, log_path);
      if (pid <= 0) return false;
      std::cout << "Web app on http://localhost:" << port << "/ in the background (PID " << pid << ", log: " << log_path
                << ")\n";
      return true;
    }
    return serve_files(web, port, host, folder) == 0;
  }

  if (!free_port(port, 2000)) {
    std::cerr << "error: port " << port << " is in use by another program: choose another with --port\n";
    return false;
  }

  std::cout << "==> Starting web application in dev mode on port " << port << "…\n";
  std::vector<std::string> args = {"npm", "run", "dev", "--", "--host", host, "--port", std::to_string(port)};

  if (daemon) {
    fs::path log_path = platform::runtime_dir() / "paperboat-web.log";
    int pid = ProcessRunner::run_detached(args, root, {}, log_path);
    if (pid > 0) {
      std::cout << "Web application started in background (PID " << pid << ", log: " << log_path << ")\n";
      return true;
    }
    return false;
  } else {
    return ProcessRunner::run_stream(args, root, {}, [](std::string_view stream, std::string_view line) {
             (stream == "stderr" ? std::cerr : std::cout) << line << std::endl;
           }) == 0;
  }
}

bool StationManager::stop_app(int port) {
  std::cout << "==> Stopping web application on port " << port << "…\n";
  if (!free_port(port, 2000)) {  // a unit of ours on it too; never another's paperboat-web.service
    std::cerr << "error: port " << port << " is held by another program, not Paperboat's web app: left alone\n";
    return false;
  }
  std::cout << "==> Web application stopped.\n";
  return true;
}

bool StationManager::restart_app(int port, const std::string& host) {
  stop_app(port);
  return start_app(port, host, false);
}

bool StationManager::build_app() {
  const fs::path root = toolkit::find_repo_root();
  if (root.empty()) {
    std::cerr << "error: repository root not found\n";
    return false;
  }

  std::cout << "==> Building web application…\n";
  auto res = ProcessRunner::run_sync({"npm", "run", "build"}, root);
  if (!res.ok()) {
    std::cerr << res.stderr_text << '\n';
    return false;
  }
  std::cout << res.stdout_text << '\n';
  std::cout << "==> Web build complete.\n";
  return true;
}

StationManifest StationManager::load_manifest(const fs::path& station_dir, std::string* error_msg) {
  StationManifest m;
  const fs::path manifest_path = station_dir / "station.toml";
  if (!fs::is_regular_file(manifest_path)) {
    if (error_msg) *error_msg = "station.toml missing in " + station_dir.string();
    return m;
  }

  try {
    auto doc = toml::parse_file(manifest_path.string());

    auto station_tbl = doc["station"].as_table();
    if (!station_tbl) {
      if (error_msg) *error_msg = "missing [station] table in " + manifest_path.string();
      return m;
    }

    if (!doc["station"]["format"].is_integer()) {
      if (error_msg) *error_msg = "missing or invalid [station].format in " + manifest_path.string();
      return m;
    }
    m.format = static_cast<int>(doc["station"]["format"].value_or(-1));
    if (m.format != 0) {
      if (error_msg)
        *error_msg = "unsupported station.toml format version " + std::to_string(m.format) + " (expected 0)";
      return m;
    }

    m.name = doc["station"]["name"].value_or(std::string{});
    m.version = doc["station"]["version"].value_or("0.1.0");
    m.engine = doc["station"]["engine"].value_or(">=0.1");
    m.language = doc["station"]["language"].value_or(std::string{});
    m.run = doc["station"]["run"].value_or(std::string{});
#ifdef _WIN32
    // A C++ station's run names the program without .exe, the same on every platform.
    if (m.language == "cpp" && !m.run.empty() && fs::path(m.run).extension().empty()) m.run += ".exe";
#endif
    m.port = static_cast<int>(doc["station"]["port"].value_or(51301));
    m.descriptor = doc["station"]["descriptor"].value_or("descriptor.toml");

    auto parse_toolkit_node = [&](const toml::node* node) {
      if (!node) return;
      if (const auto* arr = node->as_array()) {
        for (const auto& el : *arr) {
          if (auto s = el.value<std::string>()) add_unique(m.toolkits, *s);
        }
      } else if (auto s = node->value<std::string>()) {
        add_unique(m.toolkits, *s);
      }
    };
    parse_toolkit_node(doc["station"]["toolkits"].node());
    parse_toolkit_node(doc["station"]["toolkit"].node());

    if (doc["test"].is_table()) {
      m.golden = doc["test"]["golden"].value_or(std::string{});
    }

    if (doc["station"]["solver"].is_string()) {
      m.solver = doc["station"]["solver"].value<std::string>().value();
    } else if (doc["run"]["solver"].is_string()) {
      m.solver = doc["run"]["solver"].value<std::string>().value();
    }

    if (!m.solver.empty()) {
      const auto& valid_solvers = toolkit::solve::names();
      if (std::find(valid_solvers.begin(), valid_solvers.end(), m.solver) == valid_solvers.end()) {
        std::string list;
        for (const auto& s : valid_solvers) list += (list.empty() ? "" : ", ") + s;
        if (error_msg) *error_msg = "station.toml: invalid solver '" + m.solver + "' (expected one of: " + list + ")";
        return m;
      }
    }

    {
      json settings = json::object();
      if (!m.solver.empty()) settings["solver"] = m.solver;
      if (const auto* opts = doc["run"]["solver_options"].as_table()) {
        json o = json::object();
        for (const auto& [key, node] : *opts) {
          if (const auto i = node.value_exact<int64_t>()) o[std::string(key.str())] = *i;
          else if (const auto d = node.value_exact<double>()) o[std::string(key.str())] = *d;
          else o[std::string(key.str())] = nullptr;  // not a number: with_overrides says so
        }
        settings["solver_options"] = o;
      }
      if (!settings.empty()) {
        try {
          with_overrides(RunSettings{}, settings);
        } catch (const std::invalid_argument& err) {
          if (error_msg) *error_msg = std::string("station.toml [run]: ") + err.what();
          return m;
        }
        m.run_settings = settings.dump();
      }
    }

    if (m.name.empty()) {
      if (error_msg) *error_msg = "station.toml: missing required field 'name'";
      return m;
    }
    if (m.language != "cpp" && m.language != "python" && m.language != "julia") {
      if (error_msg) *error_msg = "station.toml: invalid or missing 'language' (must be 'cpp', 'python' or 'julia')";
      return m;
    }
    if (m.run.empty()) {
      if (error_msg) *error_msg = "station.toml: missing required field 'run'";
      return m;
    }
    if (m.descriptor.empty()) {
      if (error_msg) *error_msg = "station.toml: 'descriptor' cannot be empty";
      return m;
    }

    m.has_manifest = true;
  } catch (const toml::parse_error& err) {
    if (error_msg) {
      *error_msg = "station.toml parse error at line " + std::to_string(err.source().begin.line) + ":" +
                   std::to_string(err.source().begin.column) + ": " + std::string(err.description());
    }
    return m;
  } catch (const std::exception& err) {
    if (error_msg) *error_msg = err.what();
    return m;
  }

  return m;
}

int StationManager::find_free_port(int start_port, int end_port) {
  net_init();
  for (int p = start_port; p <= end_port; ++p) {
    sock_t sock = socket(AF_INET, SOCK_STREAM, 0);
    if (sock == kNoSock) continue;
#ifndef _WIN32  // on Windows SO_REUSEADDR would let bind succeed on a port that is in use
    int opt = 1;
    setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
#endif
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(static_cast<uint16_t>(p));
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(sock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == 0) {
      close_sock(sock);
      if (!is_port_listening(p)) {
        return p;
      }
    } else {
      close_sock(sock);
    }
  }
  return 0;
}

namespace {

// `check` in stages: the manifest and the folder, the catalog, a protocol smoke test on a live station, and the
// golden run. Each stage is a function over one StationCheck, and returns false when it failed, which ends the check.
struct StationCheck {
  CheckResult& res;
  const CheckProgress& progress;
  bool fast = false;
  fs::path dir;           // the station's folder (an archive's, unpacked)
  fs::path from_package;  // the archive checked, if one
  fs::path repo_root;
  toolkit::Registry registry;
  StationManifest manifest;
  fs::path descriptor;                          // dir / manifest.descriptor
  std::vector<std::string> required_toolkits;   // station.toml's, toolkit_requirements.toml's, the descriptor's
  std::vector<std::string> available_toolkits;  // what the descriptor may import: those, and every one with __all__
  StationManager::PythonEnv python;             // smoke_test.py's and golden.py's
  StationManager::HostCommand host;             // what the smoke test ran: golden runs the same
  int smoke_pid = 0, smoke_port = 0;            // the smoke test's station, stopped when the check ends

  StationCheck(CheckResult& result, const CheckProgress& on_progress) : res(result), progress(on_progress) {}
  StationCheck(const StationCheck&) = delete;
  StationCheck& operator=(const StationCheck&) = delete;
  ~StationCheck() {
    if (smoke_pid <= 0) return;
#ifdef _WIN32
    ProcessRunner::kill_pgid(smoke_pid, SIGTERM, 300);
#else
    kill(-smoke_pid, SIGTERM);
    kill(smoke_pid, SIGTERM);
#endif
    StationManager::free_port(smoke_port, 1000);
    StationManager::unregister_running_station(smoke_port);
  }

  // Each stage reports when it starts and when it ends (`simplicial check --json-stream`).
  void begin(const CheckStep& step) const {
    if (progress) progress(step, false);
  }
  void finish(const CheckStep& step) {
    res.steps.push_back(step);
    if (progress) progress(step, true);
  }
  // A stage that fails ends the check: it is the last step, its message the last error.
  bool fail(CheckStep& step, std::string message) {
    step.message = std::move(message);
    step.ok = false;
    res.errors.push_back(step.message);
    finish(step);
    return false;
  }
};

// Stage 1: the manifest, the files it names, the toolkits the station needs, and the descriptor's syntax.
bool check_manifest(StationCheck& c) {
  CheckResult& res = c.res;
  CheckStep step{"manifest", false, false, "", 0.0};
  c.begin(step);
  const auto t_start = std::chrono::steady_clock::now();

  std::string manifest_err;
  c.manifest = StationManager::load_manifest(c.dir, &manifest_err);
  const StationManifest& manifest = c.manifest;
  if (!manifest_err.empty() || !manifest.has_manifest) {
    return c.fail(step, manifest_err.empty() ? "failed to load station.toml" : manifest_err);
  }

  res.name = manifest.name;
  res.version = manifest.version;
  res.language = manifest.language;
  res.engine = manifest.engine;
  res.solver = manifest.solver;

  // A station that runs an FMU (Articula's FMU path) has no module, and no other way to run (articula#186)
  if (manifest.language == "cpp")
    if (const auto why = StationManager::fmu_refusal(c.dir, c.from_package); !why.empty()) return c.fail(step, why);

  c.descriptor = c.dir / manifest.descriptor;
  if (!fs::is_regular_file(c.descriptor)) {
    return c.fail(step, "descriptor file missing: " + manifest.descriptor);
  }

  // Dependencies: a Julia or Python station's packages are the user's, in every folder, in its runtime's user volume
  // (`paperboat package add <runtime> <package>`), not beside it.
  // Check build / entry point files
  if (manifest.language == "cpp") {
    if (!fs::is_regular_file(c.dir / "CMakeLists.txt")) {
      return c.fail(step, "CMakeLists.txt missing in C++ station: " + c.dir.string());
    }
  } else if (manifest.language == "python") {
    if (!fs::is_regular_file(c.dir / manifest.run) && !fs::is_regular_file(c.dir / "server.py")) {
      return c.fail(step, "Python entrypoint missing (" + manifest.run + " or server.py) in " + c.dir.string());
    }
  } else if (manifest.language == "julia") {
    if (!fs::is_regular_file(c.dir / manifest.run) && !fs::is_regular_file(c.dir / "server.jl")) {
      return c.fail(step, "Julia entrypoint missing (" + manifest.run + " or server.jl) in " + c.dir.string());
    }
  }

  // Check golden file if declared
  if (!manifest.golden.empty() && !fs::is_regular_file(c.dir / manifest.golden)) {
    return c.fail(step, "declared golden file missing: " + (c.dir / manifest.golden).string());
  }

  // Check required toolkits (load_toolkit_requirements: station.toml's, toolkit_requirements.toml's, the descriptor's).
  // A C++ station that runs from its module takes them from Paperboat's build image (paperboat#392), as its start does:
  // none need be installed here. Natively (native_reason, or no station host for a full check), they must be.
  const auto known = toolkit::list_toolkits(c.repo_root);
  for (const auto& r : toolkit::load_toolkit_requirements(c.dir, known)) add_unique(c.required_toolkits, r);
  const bool from_image =
      manifest.language == "cpp" && !c.required_toolkits.empty() && fs::is_regular_file(c.dir / "main.cpp") &&
      (c.fast || !StationManager::station_host().empty()) && StationManager::native_reason(c.dir, manifest).empty();
  for (const auto& tk : c.required_toolkits) {
    if (from_image) break;
    const fs::path tk_dir = toolkit::toolkit_dir(c.repo_root, tk);
    if (!fs::is_regular_file(tk_dir / "toolkit.toml")) {
      res.missing_toolkits.push_back(tk);
      res.warnings.push_back("missing required toolkit: " + tk);
    }
  }
  if (!res.missing_toolkits.empty()) {
    return c.fail(step, "missing required toolkit: " + res.missing_toolkits.front());
  }

  // Parse descriptor syntax
  bool has_all = std::find(manifest.toolkits.begin(), manifest.toolkits.end(), "__all__") != manifest.toolkits.end();
  try {
    auto doc = toml::parse_file(c.descriptor.string());
    res.domain = doc["domain"].value_or(manifest.name);
    for (const char* key : {"toolkits", "toolkit", "import"}) {
      if (auto arr = doc[key].as_array()) {
        for (const auto& el : *arr) {
          if (auto s = el.value<std::string>(); s && *s == "__all__") has_all = true;
        }
      } else if (auto s = doc[key].value<std::string>(); s && *s == "__all__") {
        has_all = true;
      }
    }
  } catch (const toml::parse_error& err) {
    return c.fail(step, "descriptor syntax error: " + c.descriptor.string() + ":" +
                            std::to_string(err.source().begin.line) + ":" + std::to_string(err.source().begin.column) +
                            ": " + std::string(err.description()));
  }

  // Available toolkits for descriptor loading (required toolkits + installed optional toolkits if __all__)
  c.available_toolkits = c.required_toolkits;
  if (has_all) {
    c.available_toolkits.push_back("__all__");
    for (const auto& k : known) {
      const fs::path tk_dir = toolkit::toolkit_dir(c.repo_root, k.name);
      if (fs::is_regular_file(tk_dir / "toolkit.toml")) add_unique(c.available_toolkits, k.name);
    }
  }

  step.duration_seconds = seconds_since(t_start);
  step.ok = true;
  step.message = "format 0, " + manifest.descriptor + ", " + manifest.language;
  if (!manifest.solver.empty()) {
    step.message += ", solver " + manifest.solver;
  }
  c.finish(step);
  res.manifest_ok = true;
  return true;
}

// The type a descriptor error names in quotes ("no block type \"x\""), or "".
std::string quoted_type(const std::string& msg) {
  const auto q1 = msg.find('"');
  if (q1 == std::string::npos) return {};
  const auto q2 = msg.find('"', q1 + 1);
  return q2 == std::string::npos ? std::string{} : msg.substr(q1 + 1, q2 - q1 - 1);
}

// Whether `type_name` is one of the domain's own blocks or station objects, which its code registers: named after the
// domain, or quoted in one of its sources.
bool is_domain_type(const fs::path& dir, const std::string& domain, const std::string& type_name) {
  if (type_name.empty()) return false;
  if (type_name == domain || type_name.starts_with(domain + "-") || type_name.starts_with(domain + "_")) return true;
  std::error_code ec;
  for (const auto& entry : fs::recursive_directory_iterator(dir, ec)) {
    if (entry.is_regular_file()) {
      auto ext = entry.path().extension().string();
      if (ext == ".cpp" || ext == ".hpp" || ext == ".h" || ext == ".py" || ext == ".jl") {
        std::ifstream ifs(entry.path());
        std::string content((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
        if (content.find("\"" + type_name + "\"") != std::string::npos ||
            content.find("'" + type_name + "'") != std::string::npos) {
          return true;
        }
      }
    }
  }
  return false;
}

// The domain's blocks and station objects are registered in C++ (or Python), which a static load cannot see: ask the
// built station what it offers. True when it answered with its counts.
bool count_from_station(StationCheck& c) {
  const StationManifest& manifest = c.manifest;
  const bool remote = manifest.language == "julia" || manifest.language == "python";
  // a C++ station's in the station host, from its module (paperboat#301); natively when it has a reason
  // (native_reason), or when no station host is installed (check is a developer's: it may build where run doesn't)
  StationManager::HostCommand host;
  if (!c.fast && manifest.language == "cpp") {
    if (!StationManager::station_host().empty() && StationManager::native_reason(c.dir, manifest).empty())
      host = StationManager::host_command(c.dir, manifest, true);
    else if (StationManager::ensure_built(c.dir, false, false, nullptr) && fs::is_regular_file(c.dir / manifest.run))
      host.command = {(c.dir / manifest.run).string()};
  }
  if (c.fast || (!remote && host.command.empty())) return false;
  std::vector<std::string> command = remote ? remote_command(c.dir) : host.command;
  command.emplace_back("--catalog");
  const auto probe = ProcessRunner::run_sync(command, c.dir);
  try {
    const auto got = nlohmann::json::parse(probe.stdout_text);
    c.res.block_count = static_cast<int>(got.at("blocks").size());
    c.res.object_count = static_cast<int>(got.at("objects").size());
    return probe.ok();
  } catch (const std::exception&) {
    return false;
  }
}

// Whether the station uses the built-in solvers: it names one, a block or station object of its catalog has a solver
// (an integrator, a lag, a `solver` parameter), or its code calls the solver API.
bool uses_solvers(const StationCheck& c) {
  if (!c.manifest.solver.empty()) return true;
  try {
    toolkit::DescriptorOptions desc_opts;
    desc_opts.optional_imports = c.available_toolkits;
    const auto cat = toolkit::load_descriptor_file(c.descriptor, c.registry, desc_opts);
    for (const auto& entry : cat.entries) {
      if (entry.def.type == "integrator" || entry.def.type == "lag") return true;
      for (const auto& p : entry.def.params)
        if (p.id == "solver") return true;
    }
    for (const auto& obj : cat.objects)
      for (const auto& p : obj.def.props)
        if (p.id == "solver") return true;
  } catch (...) {
  }
  std::error_code ec;
  for (const auto& entry : fs::recursive_directory_iterator(c.dir, ec)) {
    if (!entry.is_regular_file()) continue;
    const auto ext = entry.path().extension().string();
    if (ext != ".cpp" && ext != ".hpp" && ext != ".h" && ext != ".py" && ext != ".jl") continue;
    const auto pstr = entry.path().string();
    if (pstr.find("/build/") != std::string::npos || pstr.find("/.") != std::string::npos) continue;
    std::ifstream in(entry.path());
    std::string content((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    if (content.find("paperboat::solve") != std::string::npos || content.find("paperboat.solve") != std::string::npos ||
        content.find("paperboat::Model") != std::string::npos || content.find("paperboat.Model") != std::string::npos ||
        content.find("paperboat/toolkit/solve.hpp") != std::string::npos) {
      return true;
    }
  }
  return false;
}

// Stage 2: the catalog loads (its blocks and station objects counted), and the solver it uses starts.
bool check_catalog(StationCheck& c) {
  CheckResult& res = c.res;
  CheckStep step{"catalog", false, false, "", 0.0};
  c.begin(step);
  const auto t_start = std::chrono::steady_clock::now();

  bool catalog_success = false;
  try {
    toolkit::DescriptorOptions desc_opts;
    desc_opts.optional_imports = c.available_toolkits;
    const auto catalog = toolkit::load_descriptor_file(c.descriptor, c.registry, desc_opts);
    res.domain = catalog.domain.empty() ? res.domain : catalog.domain;
    res.block_count = static_cast<int>(catalog.entries.size());
    res.object_count = static_cast<int>(catalog.objects.size());
    res.has_starter_graph = !catalog.graph.empty();
    res.has_starter_station = !catalog.station.empty();
    catalog_success = true;
  } catch (const toolkit::DescriptorError& err) {
    std::string msg = err.what();
    if (msg.find("the catalog is empty") != std::string::npos && fs::is_directory(c.dir / "domain")) {
      res.warnings.push_back("domain defines its blocks in code: " + msg);
      catalog_success = true;
    } else if ((msg.find("no block type") != std::string::npos ||
                msg.find("no station template") != std::string::npos) &&
               is_domain_type(c.dir, res.domain, quoted_type(msg))) {
      if (!count_from_station(c))
        res.warnings.push_back("domain block/station template provided by runtime (counts need a built station): " +
                               msg);
      catalog_success = true;
    } else {
      step.message = msg;
      res.errors.push_back(msg);
    }
  } catch (const std::exception& err) {
    step.message = err.what();
    res.errors.push_back(err.what());
  }

  step.duration_seconds = seconds_since(t_start);

  if (!catalog_success) {
    step.ok = false;
    c.finish(step);
    return false;
  }

  if (uses_solvers(c)) {
    if (res.solver.empty()) {
      res.solver = "rk4";
    }
    try {
      auto s = toolkit::solve::make(res.solver);
    } catch (const std::exception& err) {
      return c.fail(step, "failed to initialize solver " + res.solver + ": " + err.what());
    }
  }

  step.ok = true;
  step.message = std::to_string(res.block_count) + " blocks, " + std::to_string(res.object_count) + " station objects";
  if (!res.solver.empty()) {
    step.message += ", solver " + res.solver;
  }
  c.finish(step);
  res.catalog_ok = true;
  return true;
}

// Stage 3: the station started (from its module in the station host, natively, or in a runtime) answers the protocol
// smoke test. It keeps running for the golden stage, and stops when the check ends.
bool check_smoke(StationCheck& c) {
  const StationManifest& manifest = c.manifest;
  CheckStep step{"smoke", false, false, "", 0.0};
  c.begin(step);
  const auto t_start = std::chrono::steady_clock::now();

  c.python = StationManager::prepare_python_env(c.repo_root, c.dir);
  // a C++ station runs in the station host, from its module (paperboat#301); natively when it has a reason
  // (native_reason) or no station host is installed, as above
  if (manifest.language == "cpp" &&
      (StationManager::station_host().empty() || !StationManager::native_reason(c.dir, manifest).empty())) {
    std::string build_err;
    if (!StationManager::ensure_built(c.dir, false, false, &build_err))
      return c.fail(step, "build failed: " + build_err);
    const fs::path bin = c.dir / manifest.run;
    if (!fs::is_regular_file(bin)) return c.fail(step, "executable not found: " + bin.string());
    c.host.command = {bin.string()};
  } else if (manifest.language == "cpp") {
    c.host = StationManager::host_command(c.dir, manifest, true);
    if (!c.host.error.empty()) return c.fail(step, c.host.error);
  }

  const int smoke_port = StationManager::find_free_port(18765, 18999);
  if (smoke_port <= 0) {
    return c.fail(step, "no ephemeral port available for smoke test");
  }

  std::vector<std::string> launch_cmd = manifest.language == "cpp" ? c.host.command : remote_command(c.dir);
  launch_cmd.insert(launch_cmd.end(), {"--port", std::to_string(smoke_port)});

  fs::path log_path = StationManager::runtime_dir() / ("smoke-" + std::to_string(smoke_port) + ".log");
  made_runtime_dir();

  auto smoke_env = run_env(manifest, {});
  const int station_pid = ProcessRunner::run_detached(launch_cmd, c.dir, smoke_env, log_path);
  if (station_pid <= 0) {
    return c.fail(step, "failed to start station process");
  }
  c.smoke_pid = station_pid;
  c.smoke_port = smoke_port;

  RunningStation rb;
  rb.port = smoke_port;
  rb.pid = station_pid;
  rb.domain = c.res.domain;
  rb.station_dir = c.dir;
  rb.started_at = current_timestamp();
  StationManager::register_running_station(rb);

  bool listening = false;
  const int tries = manifest.language == "cpp" ? 50 : 1200;  // a runtime's first start may pull its image
  for (int i = 0; i < tries; ++i) {
    if (StationManager::is_port_listening(smoke_port)) {
      listening = true;
      break;
    }
    if (!ProcessRunner::is_alive(station_pid)) {
      break;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  }

  if (!listening) {
    std::string err_output;
    std::ifstream log_file(log_path);
    if (log_file) {
      std::stringstream buf;
      buf << log_file.rdbuf();
      err_output = buf.str();
    }
    return c.fail(step, "station failed to start on port " + std::to_string(smoke_port) +
                            (err_output.empty() ? "" : ": " + err_output));
  }

  fs::path smoke_script = c.repo_root / "protocol" / "smoke_test.py";
  auto smoke_res = ProcessRunner::run_sync(
      {c.python.python_bin.string(), smoke_script.string(), "--port", std::to_string(smoke_port)}, c.repo_root,
      c.python.env, std::chrono::milliseconds(20000));

  step.duration_seconds = seconds_since(t_start);

  if (!smoke_res.ok()) {
    std::string failure_msg = output_of(smoke_res);
    if (failure_msg.empty()) failure_msg = "smoke test failed (exit code " + std::to_string(smoke_res.exit_code) + ")";
    return c.fail(step, failure_msg);
  }

  step.ok = true;
  step.message = "protocol smoke test passed on port " + std::to_string(smoke_port);
  c.finish(step);
  c.res.smoke_ok = true;
  return true;
}

// Stage 4: the golden run (golden.py) ends as the station's expected.json says, when it declares one.
bool check_golden(StationCheck& c) {
  const StationManifest& manifest = c.manifest;
  CheckStep step{"golden", false, false, "", 0.0};
  c.begin(step);
  const auto t_start = std::chrono::steady_clock::now();

  if (manifest.golden.empty()) {
    step.skipped = true;
    step.ok = true;
    step.message = "no golden test declared";
    c.finish(step);
    c.res.golden_ok = true;
    return true;
  }

  fs::path golden_script = c.repo_root / "protocol" / "golden.py";
  std::vector<std::string> golden_cmd = {c.python.python_bin.string(), golden_script.string(), c.dir.string()};
  // what the smoke test ran: a C++ station's module in the station host, or its native build
  if (manifest.language == "cpp")
    golden_cmd.insert(golden_cmd.end(), {"--command", nlohmann::json(c.host.command).dump()});
  auto golden_res = ProcessRunner::run_sync(golden_cmd, c.repo_root, c.python.env, std::chrono::milliseconds(30000));

  step.duration_seconds = seconds_since(t_start);

  if (!golden_res.ok()) {
    std::string failure_msg = output_of(golden_res);
    if (failure_msg.empty())
      failure_msg = "golden test failed (exit code " + std::to_string(golden_res.exit_code) + ")";
    return c.fail(step, failure_msg);
  }

  step.ok = true;
  step.message = manifest.golden + " matched";
  c.finish(step);
  c.res.golden_ok = true;
  return true;
}

}  // namespace

CheckResult StationManager::check_station(const fs::path& path, bool fast, const CheckProgress& progress) {
  CheckResult res;
  fs::path target = fix_pkk_typo(path.empty() ? fs::current_path() : path);
  const fs::path from_package = is_package(target) ? fs::absolute(target) : fs::path{};

  // If path is an archive (.pst or .paperboat-pkg or .pkk), unpack to a temporary directory for verification
  fs::path temp_unpack_dir;
  if (is_package(target)) {
    temp_unpack_dir = fs::temp_directory_path() / ("pb_check_" + target.stem().string());
    std::error_code ec;
    fs::remove_all(temp_unpack_dir, ec);
    auto u_res = unpack_station(target, temp_unpack_dir, /*verify=*/true);
    if (!u_res.ok) {
      // an FMU's refusal as it is (fmu_refusal), naming the package
      const bool fmu = u_res.errors.size() == 1 && u_res.errors.front().starts_with("It runs an FMU");
      res.errors.push_back(fmu ? u_res.errors.front() : "failed to unpack archive for verification");
      return res;
    }
    target = temp_unpack_dir;
  }

  struct TempCleaner {
    fs::path dir;
    ~TempCleaner() {
      if (!dir.empty()) {
        std::error_code ec;
        fs::remove_all(dir, ec);
      }
    }
  } temp_cleaner{temp_unpack_dir};

  const fs::path dir = resolve_station_dir(target);
  if (!fs::is_directory(dir)) {
    res.errors.push_back("station directory not found: " + path.string());
    return res;
  }

  // declared after temp_cleaner: the smoke test's station stops before the unpacked archive goes
  StationCheck check(res, progress);
  check.fast = fast;
  check.dir = dir;
  check.from_package = from_package;
  check.repo_root = toolkit::find_repo_root(dir);
  check.registry = toolkit::builtins();
  if (registry_extension()) registry_extension()(check.registry);

  if (!check_manifest(check) || !check_catalog(check)) return res;
  if (fast) {
    check.finish({"smoke", false, true, "skipped (--fast)", 0.0});
    check.finish({"golden", false, true, "skipped (--fast)", 0.0});
    res.ok = res.errors.empty();
    return res;
  }
  if (!check_smoke(check) || !check_golden(check)) return res;
  res.ok = res.errors.empty();
  return res;
}

namespace {

// Run scripts/package_station.py, streamed with no timeout (a .pst with bundled deps takes as long
// as it takes): its stderr progress lines go to `progress` as they come, if given, and its other stderr lines (what a
// module build says, paperboat#300) to `message`, and are kept as error text too.
ProcessResult run_packer(const std::vector<std::string>& args, const fs::path& cwd,
                         const std::vector<std::pair<std::string, std::string>>& env, const PackProgress& progress,
                         const PackMessage& message = {}) {
  ProcessResult r;
  r.exit_code = ProcessRunner::run_stream(args, cwd, env, [&](std::string_view stream, std::string_view line) {
    std::string& text = stream == "stdout" ? r.stdout_text : r.stderr_text;
    if (stream == "stderr") {
      try {
        const auto j = json::parse(line);
        const int files = j.at("files").get<int>(), total = j.at("total").get<int>();
        const auto bytes = j.at("bytes").get<uint64_t>();
        if (progress) progress(files, total, bytes);
        return;
      } catch (const std::exception&) {
      }  // not a progress line: keep it as error text
      if (message) message(std::string(line));
    }
    text.append(line);
    text += '\n';
  });
  return r;
}

}  // namespace

namespace {

#ifdef _WIN32
constexpr const char* kStationHost = "paperboat-station.exe";
constexpr const char* kPaperboat = "paperboat.exe";
#else
constexpr const char* kStationHost = "paperboat-station";
constexpr const char* kPaperboat = "paperboat";
#endif

// `name` in a folder of the PATH, or empty
fs::path on_path(const std::string& name) {
  const char* path = std::getenv("PATH");
  if (!path) return {};
  std::stringstream dirs(path);
  std::error_code ec;
  for (std::string dir; std::getline(dirs, dir, kPathSep);)
    if (!dir.empty() && fs::is_regular_file(fs::path(dir) / name, ec)) return fs::path(dir) / name;
  return {};
}

}  // namespace

fs::path StationManager::station_host() {
  if (const char* named = std::getenv("PAPERBOAT_STATION"); named && *named) return named;
  if (fs::path found = on_path(kStationHost); !found.empty()) return found;
  // beside the paperboat CLI: its packages put both in one bin/
  fs::path cli;
  if (const char* bin = std::getenv("PAPERBOAT_BIN"); bin && *bin)
    cli = fs::path(bin).has_parent_path() ? fs::path(bin) : on_path(bin);
  else cli = on_path(kPaperboat);
  std::error_code ec;
  if (!cli.empty() && fs::is_regular_file(cli.parent_path() / kStationHost, ec))
    return cli.parent_path() / kStationHost;
  return {};
}

// The FMU a station runs, named for a person ("fmu/<name>.fmu"), or empty: one in its fmu/ folder, or the one its
// sources load from PAPERBOAT_FMU_DIR (what Articula's export builds natively with)
std::string StationManager::fmu_of(const fs::path& dir) {
  std::error_code ec;
  if (fs::is_directory(dir / "fmu", ec))
    for (const auto& e : fs::directory_iterator(dir / "fmu", ec))
      if (e.path().extension() == ".fmu") return "fmu/" + e.path().filename().string();
  std::vector<fs::path> sources = {dir / "main.cpp"};
  if (fs::is_directory(dir / "domain", ec))
    for (const auto& e : fs::recursive_directory_iterator(dir / "domain", ec))
      if (e.is_regular_file(ec)) sources.push_back(e.path());
  for (const auto& f : sources) {
    std::ifstream in(f);
    const std::string text((std::istreambuf_iterator<char>(in)), {});
    if (text.find("PAPERBOAT_FMU_DIR") != std::string::npos) return "the one its sources load from PAPERBOAT_FMU_DIR";
  }
  return {};
}

std::string StationManager::fmu_refusal(const fs::path& dir, const fs::path& pst) {
  const auto fmu = fmu_of(dir);
  if (fmu.empty()) return {};
  std::string from = pst.empty() ? "<its .pst>" : pst.string();
  if (!pst.empty() && from.find_first_of(" \t'\"$`\\;&|()<>*?[]#~") != std::string::npos) {
    std::string quoted = "'";
    for (const char c : from) quoted += c == '\'' ? std::string("'\\''") : std::string(1, c);
    from = quoted + "'";
  }
  return "It runs an FMU (" + fmu +
         "), which Simplicial doesn't run: a station runs from its WebAssembly module, and an "
         "FMU is native code. Export it again on the equations path, with Articula 0.4.0 or newer: "
         "articula export --from-pst " +
         from;
}

std::string StationManager::paperboat_version() {
  fs::path cli;
  if (const char* bin = std::getenv("PAPERBOAT_BIN"); bin && *bin)
    cli = fs::path(bin).has_parent_path() ? fs::path(bin) : on_path(bin);
  else cli = on_path(kPaperboat);
  std::error_code ec;
  if (cli.empty() || !fs::is_regular_file(cli, ec)) return {};
  const auto r = ProcessRunner::run_sync({cli.string(), "--version"}, {}, {}, std::chrono::seconds(20));
  if (!r.ok()) return {};
  // "paperboat 0.4.0" or "paperboat 0.5.0-dev": its last word
  std::string line = r.stdout_text.substr(0, r.stdout_text.find('\n'));
  while (!line.empty() && std::isspace(static_cast<unsigned char>(line.back()))) line.pop_back();
  const auto space = line.rfind(' ');
  return space == std::string::npos ? line : line.substr(space + 1);
}

bool StationManager::at_least(std::string_view version, std::string_view minimum) {
  // x.y.z against x.y.z: a pre-release (0.5.0-dev, a build of what becomes 0.5.0) counts as its release
  const auto numbers = [](std::string_view v) {
    std::array<long, 3> n{0, 0, 0};
    for (std::size_t i = 0; i < n.size() && !v.empty(); ++i) {
      std::size_t used = 0;
      while (used < v.size() && std::isdigit(static_cast<unsigned char>(v[used]))) ++used;
      if (used == 0) break;
      n[i] = std::stol(std::string(v.substr(0, used)));
      v.remove_prefix(used);
      if (v.empty() || v.front() != '.') break;
      v.remove_prefix(1);
    }
    return n;
  };
  return numbers(version) >= numbers(minimum);
}

StationManager::HostCommand StationManager::host_command(const fs::path& dir, const StationManifest& manifest,
                                                         bool build,
                                                         const std::function<void(std::string_view line)>& said) {
  HostCommand out;
  const fs::path host = station_host();
  if (host.empty()) {
    // a Paperboat older than this Simplicial's minimum has none (0.4.0): too old, not missing
    const std::string version = paperboat_version();
    if (!version.empty() && !at_least(version, kMinPaperboat)) {
      out.error = "Paperboat " + version +
                  " is too old for this Simplicial, which runs a C++ station in Paperboat's station host "
                  "(paperboat-station): install Paperboat " +
                  std::string(kMinPaperboat) + " or newer";
      return out;
    }
    out.error =
        "a C++ station runs in Paperboat's station host (paperboat-station), and it isn't installed: install Paperboat "
        "(or set PAPERBOAT_STATION to it)";
    return out;
  }
  // Its module, as pack finds it (scripts/package_station.py module): current, else built now
  const fs::path repo_root = toolkit::find_repo_root(dir);
  auto py_env = prepare_python_env(repo_root, dir);
  std::vector<std::string> args = {py_env.python_bin.string(), (repo_root / "scripts" / "package_station.py").string(),
                                   "module", "--dir", dir.string()};
  if (build) args.emplace_back("--build");
  // an example's (read-only) is built and kept in the cache, never in its folder (paperboat's QA of P8, B2)
  if (const fs::path kept = examples::module_dir(dir); kept != dir / "build-wasm")
    args.insert(args.end(), {"--out", kept.string()});
  const auto r = run_packer(args, repo_root, py_env.env, {}, [&](const std::string& line) {
    if (said) said(line);
  });
  try {
    const auto j = json::parse(r.stdout_text);
    if (!j.value("ok", false)) {
      out.error = j.value("error", "the station's module isn't there");
      return out;
    }
    out.built = j.value("built", false);
    out.command = {host.string(), "--module", j.at("module").get<std::string>(), "--descriptor",
                   (dir / (manifest.descriptor.empty() ? "descriptor.toml" : manifest.descriptor)).string()};
  } catch (const std::exception& e) {
    out.error =
        "can't find the station's module: " + (r.stderr_text.empty() ? std::string(e.what()) : headline(r.stderr_text));
  }
  return out;
}

std::string StationManager::native_reason(const fs::path& dir, const StationManifest& /*manifest*/) {
  fs::path root = toolkit::find_repo_root(dir);
  if (root.empty()) root = toolkit::find_repo_root();
  std::vector<std::string> needs;  // the optional toolkits it needs
  for (const auto& t : toolkit::list_toolkits(root, dir))
    if (t.required && !t.builtin) needs.push_back(t.name);
  if (needs.empty()) return {};
  const auto list = [](const std::vector<std::string>& names) {
    std::string out;
    for (const auto& n : names) out += (out.empty() ? "" : n == names.back() ? " and " : ", ") + n;
    return out + (names.size() > 1 ? " toolkits" : " toolkit");
  };
  const fs::path repo_root = toolkit::find_repo_root(dir);
  auto py_env = prepare_python_env(repo_root, dir);
  const auto r = run_packer({py_env.python_bin.string(), (repo_root / "scripts" / "package_station.py").string(),
                             "toolkits", "--dir", dir.string()},
                            repo_root, py_env.env, {}, {});
  try {
    const auto j = json::parse(r.stdout_text);
    if (!j.value("ok", false))
      return "It runs natively, not from its module: it needs the " + list(needs) +
             ", and Paperboat can't say whether its build "
             "image carries " +
             (needs.size() > 1 ? "them" : "it") + " (" + j.value("error", std::string("no answer")) + ")";
    if (j.contains("absent"))
      return "It runs natively, not from its module: it needs the " + list(needs) +
             ", and Paperboat isn't installed here (" + j.value("absent", std::string("paperboat")) +
             " can't be run): Paperboat's build image links " + (needs.size() > 1 ? "them" : "it") +
             " into the station's module";
    if (j.value("unknown", false))
      return "It runs natively, not from its module: it needs the " + list(needs) +
             ", and this Paperboat's build image links "
             "no toolkits (from the release after Paperboat 0.4.0)";
    const auto missing = j.value("missing", std::vector<std::string>{});
    if (!missing.empty())
      return "It runs natively, not from its module: it needs the " + list(missing) +
             ", which Paperboat's build image doesn't "
             "carry yet";
    return {};
  } catch (const std::exception&) {
    return "It runs natively, not from its module: it needs the " + list(needs) +
           ", and Paperboat can't say whether its build "
           "image carries " +
           (needs.size() > 1 ? "them" : "it");
  }
}

PackResult StationManager::pack_station(const fs::path& path, const fs::path& out_path, bool /*fast*/,
                                        const PackProgress& progress, bool bundle_deps, const PackMessage& message) {
  PackResult res;
  const fs::path dir = resolve_station_dir(path);
  if (!fs::is_directory(dir)) {
    res.errors.push_back("directory not found: " + path.string());
    return res;
  }

  // Run fast check first
  auto check_res = check_station(dir, /*fast=*/true);
  if (!check_res.ok) {
    res.errors.push_back("cannot pack: station verification failed");
    for (const auto& err : check_res.errors) res.errors.push_back("  " + err);
    return res;
  }

  StationManifest manifest = load_manifest(dir);
  res.name = manifest.name.empty() ? dir.filename().string() : manifest.name;
  res.version = manifest.version.empty() ? "0.1.0" : manifest.version;

  fs::path package_out = out_path.empty() ? out_path : fs::absolute(out_path);  // the packer runs in the repo root
  if (package_out.empty()) {
    package_out = fs::current_path() / (res.name + "-" + res.version + ".pst");
  }

  const fs::path repo_root = toolkit::find_repo_root(dir);
  auto py_env = prepare_python_env(repo_root, dir);
  fs::path script = repo_root / "scripts" / "package_station.py";

  std::vector<std::string> pack_args = {
      py_env.python_bin.string(), script.string(), "pack", "--dir", dir.string(), "--out", package_out.string()};
  if (bundle_deps) pack_args.emplace_back("--bundle-deps");
  // A C++ station that runs natively (native_reason, as its start decides) has no module to build: packed without one,
  // with its reason in PACKAGE.json
  if (manifest.language == "cpp") res.native = native_reason(dir, manifest);
  if (!res.native.empty()) pack_args.push_back("--native=" + res.native);
  auto pack_proc = run_packer(pack_args, repo_root, py_env.env, progress, message);

  if (!pack_proc.ok()) {
    res.errors.push_back("packing script failed: " + output_of(pack_proc));
    return res;
  }

  try {
    auto j = json::parse(pack_proc.stdout_text);
    if (!j.value("ok", false)) {
      res.errors.push_back(j.value("error", "unknown packing error"));
      return res;
    }
    res.ok = true;
    res.package_path = package_out;
    res.name = j.value("name", res.name);
    res.version = j.value("version", res.version);
    res.file_count = j.value("file_count", 0);
    res.total_bytes = j.value("total_bytes", static_cast<uint64_t>(0));
    res.sha256 = j.value("sha256", std::string{});
    res.deps = j.value("deps", std::string{});
  } catch (const std::exception& e) {
    res.errors.push_back("failed to parse pack output: " + std::string(e.what()));
    return res;
  }

  return res;
}

UnpackResult StationManager::unpack_station(const fs::path& archive_in, const fs::path& dest_dir, bool verify,
                                            const PackProgress& progress) {
  UnpackResult res;
  const fs::path archive_path = fs::absolute(archive_in);  // the packer runs in the repo root
  if (!fs::is_regular_file(archive_path)) {
    res.errors.push_back("package archive not found: " + archive_path.string());
    return res;
  }

  const fs::path repo_root = toolkit::find_repo_root();
  auto py_env = prepare_python_env(repo_root);
  fs::path script = repo_root / "scripts" / "package_station.py";

  fs::path target_dir = dest_dir.empty() ? dest_dir : fs::absolute(dest_dir);
  if (target_dir.empty()) {
    std::string stem = archive_path.stem().string();
    target_dir = fs::current_path() / stem;
  }

  std::vector<std::string> args = {py_env.python_bin.string(), script.string(), "unpack",           "--pkg",
                                   archive_path.string(),      "--dir",         target_dir.string()};
  if (verify) args.push_back("--verify");

  auto unpack_proc = run_packer(args, repo_root, py_env.env, progress);
  if (!unpack_proc.ok()) {
    res.errors.push_back("unpack failed: " + output_of(unpack_proc));
    return res;
  }

  try {
    auto j = json::parse(unpack_proc.stdout_text);
    if (!j.value("ok", false)) {
      res.errors.push_back(j.value("error", "unknown unpack error"));
      return res;
    }
    res.ok = true;
    res.destination_dir = target_dir;
    res.name = j.value("name", "");
    res.version = j.value("version", "");
    res.file_count = j.value("file_count", 0);
  } catch (const std::exception& e) {
    res.errors.push_back("failed to parse unpack output: " + std::string(e.what()));
    return res;
  }

  if (verify) {
    // a station that runs an FMU is refused naming this package, which the export takes (articula#186)
    if (auto why = fmu_refusal(target_dir, fs::absolute(archive_in)); !why.empty()) {
      res.errors.push_back(std::move(why));
      res.ok = false;
      return res;
    }
    auto check_res = check_station(target_dir, /*fast=*/true);
    if (!check_res.ok) {
      res.errors.push_back("post-unpack verification failed:");
      for (const auto& err : check_res.errors) res.errors.push_back("  " + err);
      res.ok = false;
      return res;
    }
  }

  return res;
}

}  // namespace paperboat::core
