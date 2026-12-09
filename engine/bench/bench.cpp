// paperboat_bench (#258, E1): runs the engine's benchmark fixtures headless, natively or as WebAssembly, and says how
// long each takes and what it gave. A fixture is a flow (flows/*.psf) on a station (stations/<name>/descriptor.toml,
// its domain code linked in here), run through core::run with its records going to a sink, as a host takes them;
// nothing is written per sample. scripts/bench.sh builds it both ways and compares.
//
//   paperboat_bench <bench dir> [--fixture <name>] [--solver <name>] [--duration <s>] [--repeat <n>]
//   paperboat_bench <bench dir> --check <file>   : each fixture's records against the digests in <file>
//   paperboat_bench <bench dir> --write <file>   : write those digests
//
// Timing: one run to warm up, then --repeat runs (7 by default); one JSON line per fixture and solver with the
// median, the fastest and the slowest wall time, and the median per major step (counted as the first monitor's samples,
// one at every major step with the flows' default output options). The digest is FNV-1a 64 over every
// record (node, port, time, value), a NaN canonicalised (WebAssembly's NaN bits differ by CPU): the same digest is
// the same results, bit for bit.
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <map>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include <nlohmann/json.hpp>

#include "paperboat/core/run.hpp"
#include "paperboat/core/sample.hpp"
#include "paperboat/toolkit/descriptor.hpp"
#include "paperboat/toolkit/registry.hpp"

#include "stations/MotorMSD/domain/motor_msd.hpp"
#include "stations/MotorMSDLumped/domain/motor_msd_lumped.hpp"
#include "stations/MotorMSDPID/domain/motor_msdpid.hpp"
#include "stations/Parity/domain/parity.hpp"
#include "numbers/numbers.hpp"

namespace core = paperboat::core;
namespace tk = paperboat::toolkit;
using json = nlohmann::json;

namespace {

struct Fixture {
  std::string name;
  std::string station;  // stations/<station>/descriptor.toml
  std::string flow;  // flows/<flow>
  std::vector<std::string> solvers;
  bool numbers = false;  // QA's stations on NumericModel (numbers/), not as generated today
};

// The fixtures (engine/bench/README.md says where each comes from).
const std::vector<Fixture>& fixtures() {
  static const std::vector<Fixture> all = {
      {"pid-position", "MotorMSDLumped", "pid-position.psf", {"rk4", "rk45", "cvode"}},
      {"modelica-pid", "MotorMSDPID", "modelica-pid.psf", {"rk4", "rk45", "cvode"}},
      {"pid-position-numbers", "MotorMSDLumped", "pid-position.psf", {"rk4", "rk45", "cvode"}, true},
      {"modelica-pid-numbers", "MotorMSDPID", "modelica-pid.psf", {"rk4", "rk45", "cvode"}, true},
      {"block-chain", "Blocks", "block-chain.psf", {"rk4", "rk45"}},
      {"discrete", "Blocks", "discrete.psf", {"rk4"}},
      {"motor-msd", "MotorMSD", "motor-msd.psf", {"rk4", "rk45", "cvode"}},
      {"parity-models", "Parity", "parity-models.psf", {"rk4", "rk45", "cvode"}},
      {"special-functions", "Blocks", "special-functions.psf", {"rk4", "rk45"}},
  };
  return all;
}

const tk::Registry& registry(bool numbers) {
  static const tk::Registry values = [] {
    tk::Registry out = tk::builtins();
    motor_msd_lumped::register_motor_msd_lumped(out);
    motor_msdpid::register_motor_msdpid(out);
    motor_msd::register_motor_msd(out);
    parity::register_parity(out);
    return out;
  }();
  static const tk::Registry on_numbers = [] {
    tk::Registry out = tk::builtins();
    motor_msd_lumped_numbers::register_motor_msd_lumped(out);
    motor_msdpid_numbers::register_motor_msdpid(out);
    motor_msd::register_motor_msd(out);
    parity::register_parity(out);
    return out;
  }();
  return numbers ? on_numbers : values;
}

std::string read_file(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) throw std::runtime_error("can't read " + path);
  std::ostringstream text;
  text << in.rdbuf();
  return text.str();
}

// FNV-1a 64, one record at a time.
struct Digest {
  std::uint64_t h = 14695981039346656037ull;
  void bytes(const void* p, std::size_t n) {
    const auto* b = static_cast<const unsigned char*>(p);
    for (std::size_t i = 0; i < n; ++i) {
      h ^= b[i];
      h *= 1099511628211ull;
    }
  }
  void text(std::string_view s) {
    const std::uint64_t n = s.size();
    bytes(&n, sizeof n);
    bytes(s.data(), s.size());
  }
  void number(double v) {
    std::uint64_t bits = 0x7ff8000000000000ull;  // any NaN is one value
    if (!std::isnan(v)) std::memcpy(&bits, &v, sizeof bits);  // nan-ok: canonicalised for the digest
    bytes(&bits, sizeof bits);
  }
  std::string hex() const {
    char out[17];
    std::snprintf(out, sizeof out, "%016llx", static_cast<unsigned long long>(h));
    return out;
  }
};

struct Result {
  std::string status;
  std::size_t records = 0;
  std::size_t steps = 0;
  std::size_t nans = 0;  // values that are NaN: a fixture that blew up shows here
  std::string digest;
  double ms = 0;
};

class Bench {
 public:
  explicit Bench(std::string dir) : dir_(std::move(dir)) {}

  Result run(const Fixture& f, const std::string& solver, std::optional<double> duration) {
    const auto& cat = catalog(f.station, f.numbers);
    const json psf = json::parse(read_file(dir_ + "/flows/" + f.flow));
    const json station = cat.station.empty() ? json{{"objects", json::array()}} : json::parse(cat.station);
    json settings = psf.value("run", json::object());
    settings["solver"] = solver;
    if (duration) settings["duration"] = *duration;
    const core::Station spec{.engine = "bench", .catalog = &cat, .run = {.real_time = false}};
    Result r;
    Digest d;
    std::uint32_t first = 0;  // the first series: one sample per major step (and t = 0)
    const core::Records sink = [&](std::span<const core::Sample> samples) {
      for (const auto& s : samples) {
        ++r.records;
        if (r.records == 1) first = s.series;
        if (s.series == first) ++r.steps;
        d.text(s.node);
        d.text(s.port);
        d.number(s.t);
        d.bytes(&s.index, sizeof s.index);
        if (const double* v = std::get_if<double>(&s.v)) {
          if (std::isnan(*v)) ++r.nans;  // nan-ok: counted, so a fixture that blew up shows
          d.number(*v);
        } else if (const auto* vec = std::get_if<std::vector<double>>(&s.v)) {
          for (const double x : *vec) d.number(x);
        } else {
          d.text(std::get<std::string>(s.v));
        }
      }
    };
    std::string error;
    const core::Emit emit = [&](const json& m) {
      if (m.value("type", "") == "log" && m.value("level", "") == "error" && error.empty()) error = m.value("text", "");
    };
    const auto start = std::chrono::steady_clock::now();
    r.status = core::run("bench", psf.at("flow"), station, spec, emit, nullptr, {}, settings, nullptr, nullptr, nullptr,
                         nullptr, sink);
    r.ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
    if (r.status != "done")
      throw std::runtime_error(f.name + " on " + solver + ": " + r.status + (error.empty() ? "" : ": " + error));
    r.digest = d.hex();
    return r;
  }

 private:
  const tk::Catalog& catalog(const std::string& station, bool numbers) {
    const auto key = station + (numbers ? " numbers" : "");
    auto it = catalogs_.find(key);
    if (it == catalogs_.end())
      it = catalogs_
               .emplace(key,
                        tk::load_descriptor_file(dir_ + "/stations/" + station + "/descriptor.toml", registry(numbers)))
               .first;
    return it->second;
  }
  std::string dir_;
  std::map<std::string, tk::Catalog> catalogs_;
};

// The duration the digests are taken over: short, so a check is quick on every target.
constexpr double kCheckDuration = 3.0;

std::map<std::string, std::string> digests(Bench& bench) {
  std::map<std::string, std::string> out;
  for (const auto& f : fixtures())
    for (const auto& s : f.solvers) {
      const auto r = bench.run(f, s, kCheckDuration);
      out[f.name + " " + s] = r.digest + " " + std::to_string(r.records);
    }
  return out;
}

int usage() {
  std::fprintf(
      stderr,
      "usage: paperboat_bench <bench dir> [--fixture <name>] [--solver <name>] [--duration <s>] [--repeat <n>]\n"
      "       paperboat_bench <bench dir> --check <file> | --write <file>\n");
  return 2;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) return usage();
  const std::string dir = argv[1];
  std::optional<std::string> only, solver, check, write;
  std::optional<double> duration;
  int repeat = 7;
  for (int i = 2; i < argc; ++i) {
    const std::string arg = argv[i];
    if (i + 1 >= argc) return usage();
    const std::string value = argv[++i];
    if (arg == "--fixture") only = value;
    else if (arg == "--solver") solver = value;
    else if (arg == "--duration") duration = std::stod(value);
    else if (arg == "--repeat") repeat = std::max(1, std::stoi(value));
    else if (arg == "--check") check = value;
    else if (arg == "--write") write = value;
    else return usage();
  }
  try {
    Bench bench(dir);
    if (check || write) {
      const auto got = digests(bench);
      if (write) {
        std::ofstream out(*write);
        out << "# paperboat_bench digests (" << kCheckDuration
            << " s of each fixture): fixture solver fnv1a64 records\n";
        for (const auto& [k, v] : got) out << k << " " << v << "\n";
        return 0;
      }
      std::map<std::string, std::string> want;
      std::istringstream lines(read_file(*check));
      for (std::string line; std::getline(lines, line);) {
        if (line.empty() || line[0] == '#') continue;
        std::istringstream fields(line);
        std::string name, s, digest, records;
        fields >> name >> s >> digest >> records;
        want[name + " " + s] = digest + " " + records;
      }
      int bad = 0;
      for (const auto& [k, v] : got) {
        const auto it = want.find(k);
        if (it == want.end() || it->second != v) {
          std::fprintf(stderr, "%s: got %s, want %s\n", k.c_str(), v.c_str(),
                       it == want.end() ? "(none)" : it->second.c_str());
          ++bad;
        }
      }
      for (const auto& [k, v] : want)
        if (!got.contains(k)) std::fprintf(stderr, "%s: not run\n", k.c_str()), ++bad;
      std::printf("%s: %zu fixtures, %d differ\n", bad ? "FAIL" : "ok", got.size(), bad);
      return bad ? 1 : 0;
    }
    for (const auto& f : fixtures()) {
      if (only && f.name != *only) continue;
      for (const auto& s : f.solvers) {
        if (solver && s != *solver) continue;
        bench.run(f, s, duration);  // warm-up
        std::vector<Result> runs;
        for (int i = 0; i < repeat; ++i) runs.push_back(bench.run(f, s, duration));
        std::vector<double> ms;
        for (const auto& r : runs) ms.push_back(r.ms);
        std::ranges::sort(ms);
        const double median = ms[ms.size() / 2];
        const auto& last = runs.back();
        const json line = {{"fixture", f.name},
                           {"solver", s},
                           {"median_ms", median},
                           {"min_ms", ms.front()},
                           {"max_ms", ms.back()},
                           {"steps", last.steps},
                           {"ns_per_step", last.steps ? median * 1e6 / static_cast<double>(last.steps) : 0.0},
                           {"records", last.records},
                           {"nans", last.nans},
                           {"digest", last.digest}};
        std::printf("%s\n", line.dump().c_str());
        std::fflush(stdout);
      }
    }
  } catch (const std::exception& e) {
    std::fprintf(stderr, "paperboat_bench: %s\n", e.what());
    return 1;
  }
  return 0;
}
