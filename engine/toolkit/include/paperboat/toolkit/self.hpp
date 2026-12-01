#pragma once

#include <filesystem>

namespace paperboat::toolkit {

// User store root: $PAPERBOAT_HOME, else %LOCALAPPDATA%\paperboat (Windows), else
// $XDG_DATA_HOME/paperboat, else ~/.local/share/paperboat.
std::filesystem::path paperboat_home();

}  // namespace paperboat::toolkit
