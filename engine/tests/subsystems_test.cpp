// A package's subsystems (paperboat#259, P7, simplicial#282): the `subsystem-library` add-on's .pss files, kept
// under $PAPERBOAT_HOME/subsystems/<package>/ and shown on the library shelf under the package's name (subsystems.hpp).
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <string>

#include <catch2/catch_test_macros.hpp>

#include "paperboat/core/subsystems.hpp"

namespace fs = std::filesystem;
namespace ss = paperboat::core::subsystems;
using nlohmann::json;

namespace {

void put(const fs::path& f, const std::string& text) {
  fs::create_directories(f.parent_path());
  std::ofstream(f, std::ios::binary) << text;
}

const std::string tank = R"({"paperboat": 1, "kind": "subsystem", "name": "tank", "flow": {"nodes": [], "edges": []}})";

// its own home and its own folders (Catch2 runs the tests in any order)
struct Home {
  fs::path root;
  std::string kept;
  bool had;
  explicit Home(const std::string& name) : root(fs::temp_directory_path() / name) {
    fs::remove_all(root);
    const char* k = std::getenv("PAPERBOAT_HOME");
    had = k, kept = k ? k : "";
    setenv("PAPERBOAT_HOME", (root / "home").c_str(), 1);
  }
  ~Home() {
    if (had) setenv("PAPERBOAT_HOME", kept.c_str(), 1);
    else unsetenv("PAPERBOAT_HOME");
    fs::remove_all(root);
  }
};

}  // namespace

TEST_CASE("a package's .pss files are kept under its name, listed, and removed") {
  Home h("pb_subsystems_install");
  const fs::path from = h.root / "mytools" / "subsystem-library";
  put(from / "tank.pss", tank);
  put(from / "level-controller.pss",
      R"({"paperboat": 1, "kind": "subsystem", "name": "level-controller", "flow": {"nodes": [], "edges": []}})");
  put(from / "notes.txt", "not a subsystem");

  CHECK(ss::install("mytools", from).empty());
  CHECK(ss::dir() == h.root / "home" / "subsystems");
  CHECK(fs::is_regular_file(ss::dir() / "mytools" / "tank.pss"));
  CHECK_FALSE(fs::exists(ss::dir() / "mytools" / "notes.txt"));  // only its .pss files
  CHECK(ss::list() ==
        json::parse(R"([{"name": "mytools", "installed": true, "files": ["level-controller.pss", "tank.pss"]}])"));

  // the shelf: each file with what it holds, under the package's name
  const json shelf = ss::shelf();
  REQUIRE(shelf.size() == 2);
  CHECK(shelf[1]["package"] == "mytools");
  CHECK(shelf[1]["file"] == "tank.pss");
  CHECK(shelf[1]["pss"]["name"] == "tank");

  // again, from a folder with one file: it replaces what was there, whole
  fs::remove(from / "level-controller.pss");
  CHECK(ss::install("mytools", from).empty());
  CHECK(ss::list()[0]["files"] == json{"tank.pss"});

  CHECK(ss::uninstall("mytools").empty());
  CHECK_FALSE(fs::exists(ss::dir() / "mytools"));
  CHECK(ss::list() == json::array());
  CHECK(ss::uninstall("mytools") == "no subsystems mytools are installed");
}

TEST_CASE("an install that can't be done says why and changes nothing") {
  Home h("pb_subsystems_refused");
  const fs::path from = h.root / "src";
  put(from / "tank.pss", tank);
  REQUIRE(ss::install("mytools", from).empty());

  put(h.root / "bad" / "tank.pss", tank);
  put(h.root / "bad" / "broken.pss", "{ not json");
  CHECK(ss::install("mytools", h.root / "bad") == "broken.pss isn't a subsystem file (.pss): nothing was changed");
  put(h.root / "empty" / "a.txt", "");
  CHECK(ss::install("mytools", h.root / "empty") ==
        "no .pss files in " + (h.root / "empty").string() + ": nothing was changed");
  CHECK(ss::install("mytools", h.root / "nowhere") == "no folder " + (h.root / "nowhere").string());
  CHECK(ss::install("../up", from) == "'../up' isn't a package name");
  CHECK(ss::list()[0]["files"] == json{"tank.pss"});  // as it was
  // a half-made folder from an install that stopped is never listed
  fs::create_directories(ss::dir() / ".other.new");
  CHECK(ss::list().size() == 1);
}
