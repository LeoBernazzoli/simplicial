#pragma once

// A package's subsystems (paperboat#259, P7, simplicial#282): Simplicial's `subsystem-library` add-on kind
// (addons.toml, `make = [".pss"]`) is a folder of .pss files. `paperboat package install` runs `simplicial library
// install <package> --path <its folder>`, which keeps them in $PAPERBOAT_HOME/subsystems/<package>/; the block
// library shows them on its Subsystems shelf under the package's name (mytools/tank), so they never shadow a block.

#include <filesystem>
#include <string>

#include <nlohmann/json.hpp>

namespace paperboat::core::subsystems {

// $PAPERBOAT_HOME/subsystems
std::filesystem::path dir();

// The .pss files at the top of `from` kept as <dir>/<name>/, replacing what was there whole; "" when done, else why
// (each file must be JSON, else nothing is changed). Written beside, then renamed: a stopped install leaves no half.
std::string install(const std::string& name, const std::filesystem::path& from);
// <dir>/<name> removed; "" when done, else why.
std::string uninstall(const std::string& name);
// What is installed, by name: [{name, installed: true, files: [...]}], as `paperboat package doctor` reads a list.
nlohmann::json list();
// The shelf: every installed file with what it holds, by package and file: [{package, file, pss}].
nlohmann::json shelf();

}  // namespace paperboat::core::subsystems
