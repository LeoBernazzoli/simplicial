#include "paperboat/toolkit/self.hpp"

#include <cstdlib>

#include "paperboat/toolkit/platform.hpp"

namespace paperboat::toolkit {

namespace fs = std::filesystem;

fs::path paperboat_home() {
  if (const char* v = std::getenv("PAPERBOAT_HOME"); v && *v) return fs::path(v);
#ifdef _WIN32
  if (const char* v = std::getenv("LOCALAPPDATA"); v && *v) return fs::path(v) / "paperboat";
#endif
  if (const char* v = std::getenv("XDG_DATA_HOME"); v && *v) return fs::path(v) / "paperboat";
  const fs::path home = platform::home_dir();
  return (home.empty() ? fs::path(".") : home) / ".local" / "share" / "paperboat";
}

}  // namespace paperboat::toolkit
