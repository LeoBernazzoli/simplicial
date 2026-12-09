// StationManager, python and Julia stations' environments.

#include "common.hpp"

namespace paperboat::core {

using namespace station_manager_detail;

namespace {

// A virtualenv's interpreter in `dir`/.venv, or empty.
fs::path venv_python(const fs::path& dir) {
  if (dir.empty()) return {};
#ifdef _WIN32
  const fs::path py = dir / ".venv" / "Scripts" / "python.exe";
#else
  const fs::path py = dir / ".venv" / "bin" / "python3";
#endif
  std::error_code ec;
  return fs::is_regular_file(py, ec) ? py : fs::path{};
}

// The interpreter to run when nothing names one: python3, or on Windows python when there is no
// python3.exe on PATH (the python.org installer makes only python.exe and py.exe).
std::string default_python() {
#ifdef _WIN32
  if (const char* path = std::getenv("PATH")) {
    std::stringstream dirs(path);
    std::error_code ec;
    for (std::string dir; std::getline(dirs, dir, kPathSep);) {
      if (!dir.empty() && fs::is_regular_file(fs::path(dir) / "python3.exe", ec)) return "python3";
    }
  }
  return "python";
#else
  return "python3";
#endif
}

}  // namespace

std::vector<std::pair<std::string, std::string>> StationManager::julia_env(const fs::path& dir) {
  return isolated_julia_env(dir);
}

fs::path StationManager::python_package_dir(const fs::path& root) {
  std::error_code ec;
  if (!root.empty() && fs::is_regular_file(root / "python" / "paperboat" / "__init__.py", ec)) return root / "python";
  if (const fs::path exe = platform::exe_path(); !exe.empty()) {
    const fs::path dir = exe.parent_path().parent_path() / "lib" / "paperboat" / "python";
    if (fs::is_regular_file(dir / "paperboat" / "__init__.py", ec)) return dir;
  }
  return {};
}

StationManager::PythonEnv StationManager::prepare_python_env(const fs::path& repo_root, const fs::path& station_dir) {
  PythonEnv env;
  const fs::path root = repo_root.empty() ? toolkit::find_repo_root(station_dir) : repo_root;

  // 1. The interpreter: the station's venv, $PAPERBOAT_PYTHON, the checkout's venv, python3.
  if (fs::path py = venv_python(station_dir); !py.empty()) {
    env.python_bin = py;
  } else if (const char* named = std::getenv("PAPERBOAT_PYTHON"); named && *named) {
    if (fs::path path(named); path.has_parent_path() && !fs::is_regular_file(path)) {
      std::cerr << "warning: PAPERBOAT_PYTHON=" << named << " is not a file; using python3\n";
      env.python_bin = default_python();
    } else {
      env.python_bin = named;
    }
  } else if (fs::path root_py = venv_python(root); !root_py.empty()) {
    env.python_bin = root_py;
  } else {
    env.python_bin = default_python();
  }

  // 2. `import paperboat`: the checkout's python/, or the package's lib/paperboat/python (pb#223),
  //    and nothing else: the host's PYTHONPATH and PYTHONHOME never reach a station (#322; Python
  //    reads an empty one as unset).
  const fs::path py_dir = python_package_dir(root);
  env.env.emplace_back("PYTHONPATH", py_dir.string());
  env.env.emplace_back("PYTHONHOME", "");

  env.env.emplace_back("no_proxy", "localhost,127.0.0.1");
  env.env.emplace_back("NO_PROXY", "localhost,127.0.0.1");
  env.env.emplace_back("PYTHONUNBUFFERED", "1");  // log lines reach `paperboat run` as they are printed

  // 3. A checkout builds its C++ Python bindings (_engine*.so / .pyd) in place when missing or stale.
  //    A package ships them built.
  if (!root.empty() && py_dir == root / "python" && fs::is_regular_file(root / "python" / "CMakeLists.txt")) {
    bool need_bindings_build = false;
    bool has_so = false;
    std::error_code ec;

    // Check python/paperboat/ for _engine*.so
    fs::path pkg_dir = root / "python" / "paperboat";
    std::filesystem::file_time_type so_time;
    if (fs::is_directory(pkg_dir)) {
      for (const auto& entry : fs::directory_iterator(pkg_dir, ec)) {
        auto fn = entry.path().filename().string();
        if (fn.starts_with("_engine") && (fn.ends_with(".so") || fn.ends_with(".pyd"))) {
          has_so = true;
          so_time = fs::last_write_time(entry.path(), ec);
          break;
        }
      }
    }

    if (!has_so) {
      need_bindings_build = true;
    } else {
      // Check if python/src/engine.cpp or core/toolkit headers are newer than .so
      for (const auto& entry : fs::recursive_directory_iterator(root / "python" / "src", ec)) {
        if (entry.is_regular_file() && fs::last_write_time(entry.path(), ec) > so_time) {
          need_bindings_build = true;
          break;
        }
      }
    }

    if (need_bindings_build) {
      fs::path py_build = root / "python" / "build";
      ProcessRunner::run_sync(
          {platform::cmake_command(py_build), "-S", (root / "python").string(), "-B", py_build.string()});
      ProcessRunner::run_sync({platform::cmake_command(py_build), "--build", py_build.string(), "--config", "Release"});
    }
  }

  return env;
}

}  // namespace paperboat::core
