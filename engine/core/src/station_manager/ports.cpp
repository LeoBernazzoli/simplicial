// StationManager, ports: whether one is listening, who holds it, freeing it, a free one.

#include "common.hpp"

namespace paperboat::core {

using namespace station_manager_detail;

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

}  // namespace paperboat::core
