// Paperboat's precompile cache, ported from paperboat's src/lib/module_cache.cpp and src/lib/sha256.cpp (the
// layout, the CPU key and the header are paperboat's docs/runtime.md's): see module_cache.hpp.
#include "paperboat/toolkit/module_cache.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <random>
#include <regex>
#include <set>
#include <sstream>
#include <stdexcept>

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <sys/stat.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <io.h>
#include <windows.h>
#else
#include <unistd.h>
#endif
#ifdef __APPLE__
#include <sys/sysctl.h>
#endif

#include "paperboat/toolkit/self.hpp"

namespace paperboat::toolkit {

namespace {

constexpr std::array<std::uint32_t, 64> kK = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

constexpr std::uint32_t rotr(std::uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }

class Sha256 {
 public:
  void add(std::string_view data) {
    for (const char c : data) {
      block_[used_++] = static_cast<unsigned char>(c);
      if (used_ == 64) compress(), used_ = 0;
    }
    bits_ += static_cast<std::uint64_t>(data.size()) * 8;
  }
  std::string hex() {
    const std::uint64_t bits = bits_;
    block_[used_++] = 0x80;
    if (used_ > 56) {
      while (used_ < 64) block_[used_++] = 0;
      compress(), used_ = 0;
    }
    while (used_ < 56) block_[used_++] = 0;
    for (int i = 7; i >= 0; --i) block_[used_++] = static_cast<unsigned char>(bits >> (8 * i));
    compress();
    std::string out;
    char b[9];
    for (const auto v : h_) std::snprintf(b, sizeof b, "%08x", v), out += b;
    return out;
  }

 private:
  void compress() {
    std::array<std::uint32_t, 64> w{};
    for (std::size_t i = 0; i < 16; ++i)
      w[i] = std::uint32_t{block_[4 * i]} << 24 | std::uint32_t{block_[4 * i + 1]} << 16 |
             std::uint32_t{block_[4 * i + 2]} << 8 | block_[4 * i + 3];
    for (std::size_t i = 16; i < 64; ++i) {
      const std::uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
      const std::uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    auto [a, b, c, d, e, f, g, h] = h_;
    for (std::size_t i = 0; i < 64; ++i) {
      const std::uint32_t t1 = h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + kK[i] + w[i];
      const std::uint32_t t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      h = g, g = f, f = e, e = d + t1, d = c, c = b, b = a, a = t1 + t2;
    }
    const std::array<std::uint32_t, 8> add{a, b, c, d, e, f, g, h};
    for (std::size_t i = 0; i < 8; ++i) h_[i] += add[i];
  }
  std::array<std::uint32_t, 8> h_{0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                                  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  std::array<unsigned char, 64> block_{};
  std::size_t used_ = 0;
  std::uint64_t bits_ = 0;
};

}  // namespace

std::string sha256_hex(std::string_view data) {
  Sha256 h;
  h.add(data);
  return h.hex();
}

namespace module_cache {

namespace {

constexpr const char* kArch =
#if defined(__x86_64__) || defined(_M_X64)
    "x86_64";
#elif defined(__aarch64__) || defined(_M_ARM64)
    "aarch64";
#else
    "other";
#endif

std::string trim(std::string_view s) {
  const auto b = s.find_first_not_of(" \t\r\n");
  if (b == std::string_view::npos) return {};
  return std::string(s.substr(b, s.find_last_not_of(" \t\r\n") - b + 1));
}

// What this machine's CPU offers, as the key reads it: Linux's feature flags; elsewhere the CPU's name (macOS's
// machdep.cpu.brand_string, Windows' ProcessorNameString: libuv's, so Julia's Sys.cpu_info()[1].model)
std::string features_here() {
#if defined(_WIN32)
  char name[256] = {};
  DWORD size = sizeof name;
  if (RegGetValueA(HKEY_LOCAL_MACHINE, "HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0", "ProcessorNameString",
                   RRF_RT_REG_SZ, nullptr, name, &size) == ERROR_SUCCESS)
    return name;
  return {};
#elif defined(__APPLE__)
  char name[256] = {};
  std::size_t size = sizeof name;
  if (sysctlbyname("machdep.cpu.brand_string", name, &size, nullptr, 0) == 0) return name;
  return {};
#else
  std::ifstream in("/proc/cpuinfo");
  return cpu_features(std::string(std::istreambuf_iterator<char>(in), {}));
#endif
}

void check(const Key& k) {
  static const std::regex version(R"([0-9A-Za-z.+-]{1,64})"), cpu_re(R"([a-z0-9_]{1,16}-[0-9a-f]{16})"),
      sha(R"([0-9a-f]{64})");
  if (!std::regex_match(k.wasmtime, version) || k.wasmtime.find("..") != std::string::npos ||
      !std::regex_match(k.cpu, cpu_re) || !std::regex_match(k.sha256, sha))
    throw std::invalid_argument("not a module cache key: " + k.wasmtime + "/" + k.cpu + "/" + k.sha256);
}

void private_dirs(const fs::path& root, const fs::path& dir) {
  fs::create_directories(dir);
  for (fs::path d = dir; !d.empty() && d != root.parent_path(); d = d.parent_path()) {
    fs::permissions(d, fs::perms::owner_all, fs::perm_options::replace);
    if (d == root) break;
  }
}

// The cache trusts its writers (docs/runtime.md), so only this user may be one: the .cwasm and the folders from root
// down to it must each be this user's, not a symlink, and writable by no one else. Anything else is not loaded
bool trusted(const fs::path& root, const fs::path& f) {
#ifdef _WIN32
  (void)root, (void)f;  // %LOCALAPPDATA% is the user's own; its ACLs aren't read here
  return true;
#else
  const auto own = [](const fs::path& p, bool dir) {
    struct stat st{};
    if (::lstat(p.c_str(), &st) != 0 || (dir ? !S_ISDIR(st.st_mode) : !S_ISREG(st.st_mode))) return false;
    return st.st_uid == ::geteuid() && (st.st_mode & (S_IWGRP | S_IWOTH)) == 0;
  };
  const fs::path cpu_dir = f.parent_path(), version_dir = cpu_dir.parent_path();
  return own(f, false) && own(cpu_dir, true) && own(version_dir, true) && own(root, true);
#endif
}

}  // namespace

fs::path root() { return paperboat_home() / "cache" / "modules"; }

std::string cpu_key(std::string_view arch, std::string_view features) {
  std::istringstream in{std::string(features)};
  const std::set<std::string> words{std::istream_iterator<std::string>(in), {}};
  std::string joined;
  for (const auto& w : words) joined += (joined.empty() ? "" : " ") + w;
  return std::string(arch) + "-" + sha256_hex(joined).substr(0, 16);
}

std::string cpu_features(std::string_view cpuinfo) {
  std::istringstream in{std::string(cpuinfo)};
  for (std::string line; std::getline(in, line);) {
    if (trim(line).empty()) break;  // the first processor's block only
    const auto colon = line.find(':');
    if (colon == std::string::npos) continue;
    const std::string name = trim(std::string_view(line).substr(0, colon));
    if (name == "flags" || name == "Features") return trim(std::string_view(line).substr(colon + 1));
  }
  return {};
}

std::string cpu() {
  static const std::string here = cpu_key(kArch, features_here());
  return here;
}

Key key(std::string_view module, std::string_view wasmtime) {
  return {std::string(wasmtime), cpu(), sha256_hex(module)};
}

fs::path file(const fs::path& root, const Key& k) {
  check(k);
  return root / k.wasmtime / k.cpu / (k.sha256 + ".cwasm");
}

static std::optional<fs::path> find(const fs::path& root, const Key& k) {
  const fs::path f = file(root, k);
  std::error_code ec;
  if (!fs::is_regular_file(f, ec) || !trusted(root, f)) return std::nullopt;
  fs::last_write_time(f, fs::file_time_type::clock::now(), ec);  // used now; a read-only cache still loads
  return f;
}

std::string header(const Key& k, std::string_view payload) {
  check(k);
  return "paperboat-cwasm 1\nwasmtime " + k.wasmtime + "\ncpu " + k.cpu + "\nmodule " + k.sha256 + "\npayload " +
         sha256_hex(payload) + "\nbytes " + std::to_string(payload.size()) + "\n\n";  // nan-ok: a size
}

std::optional<std::string_view> payload(std::string_view file, const Key& k) {
  // The header's own end, then exactly the header this payload would have: its size first (cheap: a torn file stops
  // here), then its sha256 (a flipped bit)
  const auto end = file.find("\n\n");
  if (end == std::string_view::npos || end > 512) return std::nullopt;
  const std::string_view head = file.substr(0, end + 2), rest = file.substr(end + 2);
  const std::string size_line = "\nbytes " + std::to_string(rest.size()) + "\n\n";  // nan-ok: a size
  if (!head.ends_with(size_line)) return std::nullopt;
  if (head != header(k, rest)) return std::nullopt;
  return rest;
}

std::optional<std::string> load(const fs::path& root, const Key& k, bool* refused) {
  if (refused) *refused = false;
  const auto f = find(root, k);
  if (!f) return std::nullopt;
  std::ifstream in(*f, std::ios::binary);
  std::string bytes{std::istreambuf_iterator<char>(in), {}};
  if (in.bad()) return std::nullopt;  // unreadable now: a miss
  const auto p = payload(bytes, k);
  if (!p) {
    if (refused) *refused = true;
    return std::nullopt;
  }
  bytes.erase(0, bytes.size() - p->size());
  return bytes;
}

static void write_new(const fs::path& p, std::string_view bytes) {
#ifdef _WIN32
  const int fd = ::_wopen(p.c_str(), _O_CREAT | _O_EXCL | _O_WRONLY | _O_BINARY, _S_IREAD | _S_IWRITE);
#else
  const int fd = ::open(p.c_str(), O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC | O_NOFOLLOW, 0600);
#endif
  if (fd < 0) throw std::runtime_error("can't make " + p.string() + ": " + std::strerror(errno));
  bool ok = true;
  for (std::size_t done = 0; ok && done < bytes.size();) {
    const auto chunk = static_cast<unsigned>(std::min<std::size_t>(bytes.size() - done, 1u << 30));
#ifdef _WIN32
    const auto n = ::_write(fd, bytes.data() + done, chunk);
#else
    const auto n = ::write(fd, bytes.data() + done, chunk);
#endif
    if (n < 0 && errno == EINTR) continue;
    ok = n > 0;
    if (ok) done += static_cast<std::size_t>(n);
  }
  const int saved = errno;
#ifdef _WIN32
  ok = ok && ::_commit(fd) == 0;  // on disk before the rename: a crash leaves no torn .cwasm under its name
  ::_close(fd);
#else
  ok = ok && ::fsync(fd) == 0;
  ok = ::close(fd) == 0 && ok;
#endif
  if (!ok) {
    std::error_code ec;
    fs::remove(p, ec);
    throw std::runtime_error("can't write " + p.string() + ": " + std::strerror(saved ? saved : errno));
  }
}

fs::path store(const fs::path& root, const Key& k, std::string_view cwasm) {
  const fs::path f = file(root, k);
  private_dirs(root, f.parent_path());
  std::random_device rd;
  const fs::path tmp =
      f.parent_path() / ("." + f.filename().string() + ".tmp-" + std::to_string(rd()));  // nan-ok: an int
  write_new(tmp,
            header(k, cwasm) + std::string(cwasm));  // throws leaving nothing: a name taken is never ours to remove
  try {
    fs::rename(tmp, f);  // atomic: another process loading it sees the old file or the new one
  } catch (...) {
    std::error_code ec;
    fs::remove(tmp, ec);
    throw;
  }
#ifndef _WIN32
  if (const int dir = ::open(f.parent_path().c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC);
      dir >= 0) {  // the rename too
    ::fsync(dir);
    ::close(dir);
  }
#endif
  return f;
}

void forget(const fs::path& root, const Key& k) {
  std::error_code ec;
  fs::remove(file(root, k), ec);
}

}  // namespace module_cache
}  // namespace paperboat::toolkit
