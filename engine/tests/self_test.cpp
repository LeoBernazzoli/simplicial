#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <cstdlib>
#include <filesystem>
#include <string>

#include <unistd.h>

#include "paperboat/core/process.hpp"
#include "paperboat/toolkit/self.hpp"

namespace fs = std::filesystem;
namespace core = paperboat::core;
namespace tk = paperboat::toolkit;
using Catch::Matchers::ContainsSubstring;

TEST_CASE("self: paperboat_home follows PAPERBOAT_HOME") {
  const char* old = std::getenv("PAPERBOAT_HOME");
  const std::string saved = old ? old : "";
  setenv("PAPERBOAT_HOME", "/tmp/pb-self-home", 1);
  CHECK(tk::paperboat_home() == "/tmp/pb-self-home");
  if (saved.empty()) unsetenv("PAPERBOAT_HOME");
  else setenv("PAPERBOAT_HOME", saved.c_str(), 1);
}

#ifdef PAPERBOAT_TEST_CLI
// Apps update through `paperboat app` (#162): the engine never downloads or links a paperboat of its own (#167).
TEST_CASE("self: the engine outside a checkout installs nothing, and has no use or update --channel") {
  const fs::path tmp = fs::temp_directory_path() / ("pb_self_cli_test_" + std::to_string(getpid()));
  std::error_code ec;
  fs::remove_all(tmp, ec);
  fs::create_directories(tmp / "standalone");
  const fs::path standalone = tmp / "standalone" / "simplicial-engine";
  fs::copy_file(PAPERBOAT_TEST_CLI, standalone, fs::copy_options::overwrite_existing);
  const std::vector<std::pair<std::string, std::string>> env = {
      {"PAPERBOAT_ROOT", ""},
      {"PAPERBOAT_HOME", (tmp / "home").string()},
      {"PAPERBOAT_BIN_DIR", (tmp / "bin").string()},
      {"PAPERBOAT_ARCHIVE", (tmp / "missing.tar.gz").string()},
      {"HOME", (tmp / "user").string()},
  };

  const auto cmds = core::ProcessRunner::run_sync({standalone.string(), "commands", "--json"}, tmp / "standalone", env);
  CHECK(cmds.ok());
  CHECK_THAT(cmds.stdout_text, !ContainsSubstring("installing paperboat"));
  CHECK_THAT(cmds.stdout_text, !ContainsSubstring("\"use\""));
  CHECK_THAT(cmds.stdout_text, !ContainsSubstring("--channel"));
  CHECK_FALSE(fs::exists(tmp / "home" / "self"));
  CHECK_FALSE(fs::exists(tmp / "bin"));

  const auto use = core::ProcessRunner::run_sync({standalone.string(), "use"}, tmp / "standalone", env);
  CHECK(use.exit_code == 2);
  CHECK_THAT(use.stderr_text, ContainsSubstring("unknown command"));
  fs::remove_all(tmp, ec);
}
#endif
