// A package's subsystems: subsystems.hpp.
#include "paperboat/core/subsystems.hpp"

#include <algorithm>
#include <fstream>
#include <regex>
#include <vector>

#include "paperboat/core/workspace.hpp"

namespace fs = std::filesystem;
using nlohmann::json;

namespace paperboat::core::subsystems {

namespace {

// an add-on's name as paperboat takes it (letters, digits, . _ -), never a path
bool valid(const std::string& name) {
  static const std::regex re("[A-Za-z0-9_][A-Za-z0-9._-]{0,127}");
  return std::regex_match(name, re) && name != "." && name != "..";
}

// the .pss files at the top of a folder, by name
std::vector<fs::path> pss_in(const fs::path& folder) {
  std::vector<fs::path> out;
  std::error_code ec;
  for (const auto& e : fs::directory_iterator(folder, ec))
    if (e.is_regular_file(ec) && e.path().extension() == ".pss") out.push_back(e.path());
  std::ranges::sort(out);
  return out;
}

}  // namespace

fs::path dir() { return workspace::home() / "subsystems"; }

std::string install(const std::string& name, const fs::path& from) {
  if (!valid(name)) return "'" + name + "' isn't a package name";
  std::error_code ec;
  if (!fs::is_directory(from, ec)) return "no folder " + from.string();
  const auto files = pss_in(from);
  if (files.empty()) return "no .pss files in " + from.string() + ": nothing was changed";
  for (const auto& f : files)
    if (const json doc = workspace::read(f); !doc.is_object())
      return f.filename().string() + " isn't a subsystem file (.pss): nothing was changed";
  const fs::path to = dir() / name, beside = dir() / ("." + name + ".new");
  fs::remove_all(beside, ec);
  fs::create_directories(beside, ec);
  for (const auto& f : files)
    if (fs::copy_file(f, beside / f.filename(), ec); ec) {
      const std::string why = "can't copy " + f.filename().string() + ": " + ec.message() + ": nothing was changed";
      fs::remove_all(beside, ec);
      return why;
    }
  fs::remove_all(to, ec);
  fs::rename(beside, to, ec);
  return ec ? "can't keep " + to.string() + ": " + ec.message() : "";
}

std::string uninstall(const std::string& name) {
  std::error_code ec;
  if (!valid(name) || !fs::is_directory(dir() / name, ec)) return "no subsystems " + name + " are installed";
  fs::remove_all(dir() / name, ec);
  return ec ? "can't remove " + (dir() / name).string() + ": " + ec.message() : "";
}

json list() {
  std::vector<fs::path> packages;
  std::error_code ec;
  for (const auto& e : fs::directory_iterator(dir(), ec))
    if (e.is_directory(ec) && valid(e.path().filename().string()) && !e.path().filename().string().starts_with("."))
      packages.push_back(e.path());
  std::ranges::sort(packages);
  json out = json::array();
  for (const auto& p : packages) {
    json files = json::array();
    for (const auto& f : pss_in(p)) files.push_back(f.filename().string());
    out.push_back({{"name", p.filename().string()}, {"installed", true}, {"files", files}});
  }
  return out;
}

json shelf() {
  json out = json::array();
  for (const auto& p : list())
    for (const auto& f : p["files"]) {
      const std::string file = f;
      if (json doc = workspace::read(dir() / p["name"].get<std::string>() / file); doc.is_object())
        out.push_back({{"package", p["name"]}, {"file", file}, {"pss", std::move(doc)}});
    }
  return out;
}

}  // namespace paperboat::core::subsystems
