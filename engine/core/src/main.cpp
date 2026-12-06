// A station's command line: serve the protocol, or run the starter once (`--run`) for a
// test that checks a station's result without a UI.

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <io.h>
#else
#include <fcntl.h>
#include <unistd.h>
#endif

#include "paperboat/core/server.hpp"
#include "paperboat/core/record.hpp"

namespace paperboat::core {
namespace {

// `--run`'s own stdout (#254): the protocol goes to a copy of descriptor 1 taken at start, and
// descriptor 1 is pointed at stderr while the station runs, so nothing its code or a library
// prints (an FMU's runtime writes its log to stdout) reaches the JSON lines.
class ProtocolOut final : std::streambuf {
 public:
  ProtocolOut() {
    std::cout.flush();
    std::fflush(stdout);
    // The copy is never inherited: a child the station starts (a helper left running) would hold the
    // run's stdout open, and a reader waiting for its end would wait for that child.
#if defined(_WIN32)
    const int copy = _dup(_fileno(stdout));
    if (copy >= 0) SetHandleInformation(reinterpret_cast<HANDLE>(_get_osfhandle(copy)), HANDLE_FLAG_INHERIT, 0);
    file_ = copy >= 0 ? _fdopen(copy, "wb") : nullptr;  // binary: the JSON lines end in \n, as on every platform
    if (file_ && _dup2(_fileno(stderr), _fileno(stdout)) != 0) close();
    // and the process's standard output handle, for code on another C runtime (an FMU built with MinGW) or WriteFile
    if (file_) SetStdHandle(STD_OUTPUT_HANDLE, GetStdHandle(STD_ERROR_HANDLE));
    if (file_) std::setvbuf(stdout, nullptr, _IONBF, 0);  // MSVC's _IOLBF is full buffering
#else
    const int copy = ::fcntl(STDOUT_FILENO, F_DUPFD_CLOEXEC, 3);
    file_ = copy >= 0 ? ::fdopen(copy, "w") : nullptr;
    if (file_ && ::dup2(STDERR_FILENO, STDOUT_FILENO) < 0) close();
    if (file_) std::setvbuf(stdout, nullptr, _IOLBF, BUFSIZ);  // what is printed reaches stderr line by line, in order
#endif
    if (!file_) std::cerr << "warning: --run could not set stdout apart: what the station prints goes into the protocol's lines\n";
  }
  ~ProtocolOut() override { close(); }
  ProtocolOut(const ProtocolOut&) = delete;
  ProtocolOut& operator=(const ProtocolOut&) = delete;
  // The stream to write the protocol to: std::cout when stdout couldn't be set apart.
  std::ostream& stream() { return file_ ? out_ : std::cout; }

 private:
  void close() {
    if (file_) std::fclose(file_);
    file_ = nullptr;
  }
  int_type overflow(int_type c) override {
    if (traits_type::eq_int_type(c, traits_type::eof())) return traits_type::not_eof(c);
    return std::fputc(traits_type::to_char_type(c), file_) == EOF ? traits_type::eof() : c;
  }
  std::streamsize xsputn(const char* s, std::streamsize n) override {
    return static_cast<std::streamsize>(std::fwrite(s, 1, static_cast<std::size_t>(n), file_));
  }
  int sync() override { return std::fflush(file_) == 0 ? 0 : -1; }

  std::FILE* file_ = nullptr;
  std::ostream out_{this};
};

// `--run`'s protocol stream, once (#302): taken as the process starts, before the station's main() and its
// static constructors print anything, when the command line asks for --run; else when paperboat::main runs it.
ProtocolOut& protocol_out() {
  static ProtocolOut out;
  return out;
}

std::mutex g_restart_mutex;
std::vector<std::string> g_restart_args;
std::function<void()> g_restart_handler;

}  // namespace

void remember_args(int argc, char** argv) {
  std::vector<std::string> args;
  args.reserve(static_cast<std::size_t>(std::max(argc, 0)));
  for (int i = 0; i < argc; ++i) {
    if (argv[i]) args.emplace_back(argv[i]);
  }
  remember_args(std::move(args));
}

void remember_args(std::vector<std::string> args) {
  std::lock_guard lock(g_restart_mutex);
  g_restart_args = std::move(args);
}

void set_restart_handler(std::function<void()> on_restart) {
  std::lock_guard lock(g_restart_mutex);
  g_restart_handler = std::move(on_restart);
}

void exec_remembered_args() {
  std::vector<std::string> args;
  {
    std::lock_guard lock(g_restart_mutex);
    args = g_restart_args;
  }
  if (args.empty()) return;
#if defined(_WIN32)
  // The CLI keeps its station in a kill-on-close job: a process started here would die with the
  // CLI when it sees us exit. Ask it to start us again instead, so the rebuilt binary runs.
  if (const char* supervised = std::getenv(kSupervisedEnv); supervised && *supervised) std::exit(kRestartExit);
  // Otherwise start the same program again, detached, and end this one, so the binary that serves
  // the port next is the one just rebuilt (a toolkit install asks for this).
  std::string command;
  for (const auto& arg : args) {
    if (!command.empty()) command += ' ';
    command += '"';
    for (char c : arg) {
      if (c == '"') command += '\\';
      command += c;
    }
    command += '"';
  }
  STARTUPINFOA startup{};
  startup.cb = sizeof(startup);
  PROCESS_INFORMATION process{};
  if (CreateProcessA(nullptr, command.data(), nullptr, nullptr, FALSE, DETACHED_PROCESS, nullptr, nullptr, &startup, &process)) {
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
  }
  std::exit(0);
#else
  std::vector<char*> argv;
  argv.reserve(args.size() + 1);
  for (auto& a : args) argv.push_back(a.data());
  argv.push_back(nullptr);
  execvp(argv[0], argv.data());
#endif
}

bool restart_process() {
  std::function<void()> handler;
  bool has_args = false;
  {
    std::lock_guard lock(g_restart_mutex);
    handler = g_restart_handler;
    has_args = !g_restart_args.empty();
  }
  if (handler) {
    handler();
    return true;
  }
  if (!has_args) return false;
  exec_remembered_args();
  return false;
}

Options parse_options(int argc, char** argv, int default_port) {
  Options options{.port = default_port, .run = false};
  for (int i = 1; i < argc; ++i) {
    const std::string arg = argv[i];
    if (arg == "--run") {
      options.run = true;
    } else if (arg == "--catalog") {
      options.catalog = true;
    } else if (arg == "--port" && i + 1 < argc) {
      options.port = std::stoi(argv[++i]);
    } else if (arg == "--var" && i + 1 < argc) {
      const std::string setting = argv[++i];
      const auto eq = setting.find('=');
      if (eq == std::string::npos || eq == 0) throw std::invalid_argument("--var takes name=value, not " + setting);
      options.vars.emplace_back(setting.substr(0, eq), setting.substr(eq + 1));
    } else if (arg == "--duration" && i + 1 < argc) {
      options.duration = std::stod(argv[++i]);
    } else if (arg == "--psf" && i + 1 < argc) {
      options.psf = argv[++i];
    } else {
      throw std::invalid_argument("unknown option " + arg + " (use --port N, --run, --catalog, --duration S, --psf P, --var name=value)");
    }
  }
  return options;
}

namespace {

// A station's own command line asking for --run: only the options parse_options reads (another program that links the
// SDK, the CLI's `run <dir> --run` say, has its own commands and is left alone), and never --catalog (it prints to stdout).
bool asks_run(int argc, char** argv) {
  if (argc <= 1 || !argv) return false;
  try {
    const Options options = parse_options(argc, argv, 0);
    return options.run && !options.catalog;
  } catch (const std::exception&) {
    return false;
  }
}

// Before every other static constructor in the station's program, as the C runtime hands them argv: ELF runs a
// constructor with a priority (101, the first one programs may take) ahead of every one without; Mach-O and the
// Windows CRT run them in link order. What a shared library prints as it loads still comes first (docs/stations.rst).
#if defined(_WIN32)
const bool g_taken_early = [] {
  if (asks_run(__argc, __argv)) protocol_out();
  return true;
}();
#else
__attribute__((constructor(101))) void take_stdout_early(int argc, char** argv, char**) {
  if (asks_run(argc, argv)) protocol_out();
}
#endif

}  // namespace

namespace {

// `vars` (name, text) set over the variable list `list`, each value read as its variable's type.
json set_vars(json list, const std::vector<std::pair<std::string, std::string>>& vars) {
  for (const auto& [name, text] : vars) {
    auto it = std::ranges::find_if(list, [&](const json& v) { return v.at("name") == name; });
    if (it == list.end()) {
      std::string known;
      for (const auto& v : list) known += (known.empty() ? "" : ", ") + v.at("name").get<std::string>();
      throw std::invalid_argument("--var " + name + ": no such variable" + (known.empty() ? "" : " (this station has " + known + ")"));
    }
    const auto type = it->at("type").get<std::string>();
    json value = text;
    if (type == "number") {
      std::size_t used = 0;
      double x = 0;
      try {
        x = std::stod(text, &used);
      } catch (const std::exception&) {
        used = 0;
      }
      if (used == 0 || used != text.size()) throw std::invalid_argument("--var " + name + ": a number, not \"" + text + "\"");
      value = x;
    } else if (type == "boolean") {
      if (text != "true" && text != "false") throw std::invalid_argument("--var " + name + ": true or false, not \"" + text + "\"");
      value = text == "true";
    }
    it->erase("expr");  // a formula's value set by hand
    (*it)["value"] = std::move(value);
  }
  return list;
}

}  // namespace

json with_vars(const toolkit::Catalog& catalog, const std::vector<std::pair<std::string, std::string>>& vars) {
  return set_vars(catalog.variables.empty() ? json::array() : json::parse(catalog.variables), vars);
}

namespace {

// A part of a flow file that must have a shape: refused with where it is (#253).
void expect(bool ok, const std::string& what) {
  if (!ok) throw std::invalid_argument("flow file: " + what);
}

// A variable list: objects with a name.
void expect_variables(const json& list, const std::string& where) {
  expect(list.is_array(), where + " is not a list");
  for (const auto& v : list) expect(v.is_object() && v.contains("name") && v["name"].is_string(), where + " has an entry that is not a variable");
}

json part(const json& in, const char* key, json fallback) { return in.contains(key) && !in[key].is_null() ? in[key] : std::move(fallback); }

FlowStart read_flow(const toolkit::Catalog& catalog, const json& psf) {
  FlowStart start{.graph = json::parse(catalog.graph),
                  .station = catalog.station.empty() ? json() : json::parse(catalog.station),
                  .variables = catalog.variables.empty() ? json::array() : json::parse(catalog.variables)};
  if (psf.is_null()) return start;
  expect(psf.is_object(), "not an object");
  const json version = part(psf, "paperboat", 0);
  expect(version.is_number_integer() && version.get<long long>() >= 0, "\"paperboat\" is not a format number");
  const auto format = version.get<long long>();
  if (format > 1) throw std::invalid_argument("flow file format " + std::to_string(format) + " is newer than this station reads (1)");
  if (psf.contains("flow") && psf["flow"].is_object()) {
    // the graph's shape too (#297): a node's id and type are text, read as such on the way to the run
    const json& flow = psf["flow"];
    const json nodes = part(flow, "nodes", json::array()), edges = part(flow, "edges", json::array());
    expect(nodes.is_array(), "\"flow.nodes\" is not a list");
    for (const auto& n : nodes)
      expect(n.is_object() && n.contains("id") && n["id"].is_string() && n.contains("type") && n["type"].is_string(),
             "\"flow.nodes\" has a node that is not an object with a text id and type");
    expect(edges.is_array(), "\"flow.edges\" is not a list");
    start.graph = flow;
  }
  if (psf.contains("run") && psf["run"].is_object()) start.run = psf["run"];
  const json own = part(psf, "variables", json::array());
  expect_variables(own, "\"variables\"");
  const auto find_var = [](json& list, const std::string& name) {
    return std::ranges::find_if(list, [&](const json& v) { return v["name"] == name; });
  };
  if (format == 0) {  // full copies, read as upgrade() in web/src/project.ts: the station's variables the file leaves out are kept
    if (psf.contains("station_objects")) start.station = psf["station_objects"];
    for (const auto& v : own) {
      auto it = find_var(start.variables, v["name"].get<std::string>());
      if (it == start.variables.end()) start.variables.push_back(v);
      else *it = v;
    }
    return start;
  }
  // Format 1: the overrides over the station's starter, as the page applies them (web/src/project.ts applyOverrides).
  // Format 0's full copies in a file that says 1 (a hand-written one): left out, with a word (#304).
  if (psf.contains("station_objects"))
    start.misfits.push_back("station_objects: format 1 reads the Station's changes from \"overrides\", not \"station_objects\" (format 0's)");
  const json overrides = part(psf, "overrides", json::object());
  expect(overrides.is_object(), "\"overrides\" is not an object");
  const json variable_changes = part(overrides, "variables", json::object());
  const json changed = part(overrides, "objects", json::object());
  const json added = part(overrides, "added", json::array());
  const json removed = part(overrides, "removed", json::array());
  expect(variable_changes.is_object(), "\"overrides.variables\" is not an object");
  expect(changed.is_object(), "\"overrides.objects\" is not an object");
  for (const auto& [id, o] : changed.items()) {
    expect(o.is_object(), "\"overrides.objects." + id + "\" is not an object");
    expect(part(o, "props", json::object()).is_object(), "\"overrides.objects." + id + ".props\" is not an object");
    expect(part(o, "links", json::object()).is_object(), "\"overrides.objects." + id + ".links\" is not an object");
  }
  expect(added.is_array(), "\"overrides.added\" is not a list");
  for (const auto& o : added)
    expect(o.is_object() && o.contains("id") && o["id"].is_string() && o.contains("type") && o["type"].is_string(),
           "\"overrides.added\" has an entry that is not an object with an id and a type");
  expect(removed.is_array() && std::ranges::all_of(removed, [](const json& r) { return r.is_string(); }), "\"overrides.removed\" is not a list of ids");

  for (const auto& [name, change] : variable_changes.items()) {
    auto it = find_var(start.variables, name);
    if (it == start.variables.end()) {
      start.misfits.push_back("variables." + name + ": the station has no variable " + name);
    } else if (!change.is_object()) {
      (*it)["value"] = change;
    } else {
      for (const auto& [key, value] : change.items()) {
        if (value.is_null()) it->erase(key);
        else (*it)[key] = value;
      }
    }
  }
  if (!start.station.is_object() || !start.station.contains("objects") || !start.station["objects"].is_array()) {
    for (const auto& [id, o] : changed.items()) start.misfits.push_back("objects." + id + ": the station has no objects");
    for (const auto& o : added) start.misfits.push_back("added." + o["id"].get<std::string>() + ": the station has no objects");
  } else {
    const auto id_of = [](const json& o) { return o.is_object() ? o.value("id", "") : std::string(); };
    json objects = json::array();
    for (const auto& o : start.station["objects"])
      if (std::ranges::none_of(removed, [&](const json& r) { return r == id_of(o); })) objects.push_back(o);
    const auto def_of = [&](const std::string& type) -> const toolkit::ObjectDef* {
      for (const auto& e : catalog.objects)
        if (e.def.type == type) return &e.def;
      return nullptr;
    };
    for (const auto& [id, o] : changed.items()) {
      auto it = std::ranges::find_if(objects, [&](const json& x) { return id_of(x) == id; });
      if (it == objects.end()) {
        start.misfits.push_back("objects." + id + ": no object " + id);
        continue;
      }
      const toolkit::ObjectDef* def = def_of(it->value("type", ""));
      const json props = part(o, "props", json::object()), links = part(o, "links", json::object());
      for (const auto& [k, value] : props.items()) {
        if (def && std::ranges::none_of(def->props, [&](const auto& p) { return p.id == k; })) {
          start.misfits.push_back("objects." + id + "." + k + ": " + id + " has no property " + k);
        } else {
          (*it)["props"][k] = value;
        }
      }
      for (const auto& [k, to] : links.items()) {
        if (def && std::ranges::find(def->links, k) == def->links.end()) {
          start.misfits.push_back("objects." + id + "." + k + ": " + id + " has no link " + k);
        } else if (to.is_null()) {
          if (it->contains("links") && (*it)["links"].is_object()) (*it)["links"].erase(k);
        } else {
          (*it)["links"][k] = to;
        }
      }
      if (o.contains("pos") && !o["pos"].is_null()) (*it)["pos"] = o["pos"];  // as the page: no pos, no place
    }
    for (const auto& o : added) {
      const std::string id = o["id"].get<std::string>(), type = o["type"].get<std::string>();
      if (std::ranges::any_of(objects, [&](const json& x) { return id_of(x) == id; })) {
        start.misfits.push_back("added." + id + ": the station has its own " + id);
      } else if (!def_of(type)) {
        start.misfits.push_back("added." + id + ": the station has no " + type + " objects");
      } else {
        objects.push_back(o);
      }
    }
    start.station["objects"] = std::move(objects);
  }
  for (const auto& v : own) start.variables.push_back(v);  // the flow's own, after the station's
  return start;
}

}  // namespace

FlowStart flow_start(const toolkit::Catalog& catalog, const json& psf) {
  try {
    return read_flow(catalog, psf);
  } catch (const json::exception& err) {  // a shape not checked above: still a message, never an abort
    throw std::invalid_argument(std::string("flow file: ") + err.what());
  }
}

std::string run_starter(const Station& station, std::ostream& out, const std::vector<std::pair<std::string, std::string>>& vars,
                        std::optional<double> duration) {
  Station headless = station;
  headless.run.real_time = false;
  if (duration) headless.run.duration = *duration;
  const auto& catalog = *station.catalog;
  if (!catalog.missing_imports.empty()) {
    std::string missing;
    for (const auto& m : catalog.missing_imports) missing += (missing.empty() ? "" : ", ") + m;
    out << json({{"type", "log"}, {"level", "error"}, {"text", "cannot run starter: missing required toolkits: " + missing}}).dump() << '\n';
    out << json({{"type", "run.finished"}, {"run", "run-1"}, {"status", "failed"}}).dump() << '\n';
    out.flush();
    return "failed";
  }
  // The flow file's starter (#253), with --var over its variables.
  FlowStart start = flow_start(catalog, station.initial_psf);
  json graph = std::move(start.graph);
  json station_objects = std::move(start.station);
  json variables = set_vars(std::move(start.variables), vars);
  if (start.run.is_object()) headless.run = with_overrides(headless.run, start.run);
  for (const auto& misfit : start.misfits)
    out << json({{"type", "log"}, {"level", "warn"}, {"text", "flow file: left out " + misfit}}).dump() << '\n';
  // A headless record (#277), when `paperboat run/open --record` asked for one: with what the flow file left out.
  std::optional<RunRecord> record;
  if (auto meta = record_meta_from_env()) {
    json request = {{"graph", graph}, {"station", station_objects}, {"variables", variables}, {"settings", settings_json(headless.run)}};
    if (!start.misfits.empty()) request["left_out"] = start.misfits;
    record.emplace(std::move(*meta), station.engine, std::move(request));
  }
  const auto emit = [&out, &record](const json& msg) {
    if (record) {
      try {
        record->add(msg);
      } catch (const std::exception& err) {
        std::cerr << "error: cannot write run record: " << err.what() << '\n';
        record.reset();
      }
    }
    out << msg.dump() << '\n';
  };
  const auto status = run("run-1", graph, station_objects, headless, emit, nullptr, {}, nullptr, variables);
  out.flush();  // a host may end the process right after (the Python bindings do)
  return status;
}

int main(const Station& station, int argc, char** argv, int default_port) {
  {
    std::lock_guard lock(g_restart_mutex);
    if (g_restart_args.empty()) {  // a host (remote.cpp) may have remembered its own command line first
      for (int i = 0; i < argc; ++i)
        if (argv[i]) g_restart_args.emplace_back(argv[i]);
    }
  }
  Options options;
  try {
    options = parse_options(argc, argv, default_port);
  } catch (const std::exception& err) {
    std::cerr << err.what() << '\n';
    return 2;
  }
  Station b = station;
  if (const char* run = std::getenv("PAPERBOAT_RUN"); run && *run) {  // station.toml's [run], from paperboat
    try {
      b.run = with_overrides(b.run, json::parse(run));
    } catch (const std::exception& err) {
      std::cerr << "error: PAPERBOAT_RUN (station.toml [run]): " << err.what() << '\n';
      return 2;
    }
  }
  if (!options.psf.empty()) {
    try {
      b.initial_psf = load_json(options.psf);
      b.initial_psf_name = std::filesystem::path(options.psf).stem().string();
      if (b.initial_psf_name.ends_with(".paperboat")) {
        b.initial_psf_name = b.initial_psf_name.substr(0, b.initial_psf_name.size() - 10);
      }
    } catch (const std::exception& err) {
      std::cerr << "error: cannot load flow file " << options.psf << ": " << err.what() << '\n';
      return 1;
    }
  }
  if (options.catalog) {
    // What the station really offers, with the blocks and station objects its code registered
    json blocks = json::array(), objects = json::array();
    for (const auto& e : b.catalog->entries) blocks.push_back(e.def.type);
    for (const auto& o : b.catalog->objects) objects.push_back(o.def.type);
    std::cout << json{{"blocks", blocks}, {"objects", objects}}.dump() << '\n';
    return 0;
  }
  if (options.run) {
    try {
      return run_starter(b, protocol_out().stream(), options.vars, options.duration) == "done" ? 0 : 1;
    } catch (const std::invalid_argument& err) {
      std::cerr << err.what() << '\n';
      return 2;
    }
  }
  return serve(b, options.port);
}

}  // namespace paperboat::core
