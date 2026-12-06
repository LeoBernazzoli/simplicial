#pragma once

// Run record v1 (#277): what one run of a station did, as plain JSON next to the project.
//
// `paperboat run --record <dir>` and `paperboat open ... --record <dir>` set PAPERBOAT_RECORD
// for the station. The station keeps every protocol message its run sends (signals, the
// Station's scene, the graph and variables it was given) and writes `<dir>/record.json` when
// the run finishes. A reader can replay it, diff two runs, or open it in a Studio.

#include <filesystem>
#include <cstddef>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "paperboat/core/server.hpp"

namespace paperboat::core {

/** A record that cannot be kept: a directory that cannot be made, a file that cannot be written. */
class RecordError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

struct RecordMeta {
  std::filesystem::path dir;
  std::string tool_version;      // paperboat's own version (PAPERBOAT_VERSION)
  std::string command;           // the command line that asked for the run (PAPERBOAT_COMMAND)
  std::string station_version;   // the station's version from station.toml (PAPERBOAT_STATION_VERSION)
};

/** PAPERBOAT_RECORD and the version/command hints the CLI passes; null when no record was asked for. */
std::optional<RecordMeta> record_meta_from_env();

/** The Station's history a record keeps at most, as the page's replay does (web/src/replay.ts, #289): this many scene
 *  frames or about this many bytes, whichever comes first. */
inline constexpr std::size_t kMaxSceneFrames = 20000;
inline constexpr std::size_t kMaxSceneBytes = std::size_t{64} * 1024 * 1024;

/**
 * One run's record. `begin` takes the graph.run request (flow, station, variables, settings);
 * `add` takes every message the run sends. `run.finished` writes the file, atomically: a reader
 * never sees a half-written record.
 */
class RunRecord {
 public:
  RunRecord(RecordMeta meta, std::string engine, json request, json toolkits = json::array());

  /** The graph.run request that started this run. */
  void begin(const json& request);
  /** A run message; `run.finished` writes the record. */
  void add(const json& message);
  /** The scene's budget (#289): kMaxSceneFrames and kMaxSceneBytes unless a test asks for less. */
  void budget(std::size_t frames, std::size_t bytes);

  bool finished() const { return finished_; }
  const std::filesystem::path& path() const { return path_; }
  /** The record as written. */
  json document() const;
  /** Write it now (also called by add on run.finished). Throws RecordError. */
  void write();

 private:
  RecordMeta meta_;
  std::string engine_;
  json request_ = json::object();
  json toolkits_ = json::array();

  std::vector<json> signals_;
  json scene_base_ = nullptr;
  // The Station's motion within its budget (#289): past it, neighbouring frames merge evenly into the later one (the
  // first and last stay) and from then on one frame in `thinned_` is kept, as the page's ReplayStore and TraceBuffer do.
  std::vector<json> scene_frames_;
  std::vector<std::size_t> frame_sizes_;
  std::size_t scene_bytes_ = 0;
  std::size_t thinned_ = 1;
  std::size_t open_ = 0;  // patches merged into the last frame since it was opened
  std::size_t max_frames_ = kMaxSceneFrames;
  std::size_t max_bytes_ = kMaxSceneBytes;
  double scene_time_ = 0;
  void add_frame(double t, const json& entities);
  void thin();
  bool have_scene_ = false;

  std::string run_id_;
  std::string status_;
  std::string started_at_;
  std::string finished_at_;
  bool started_ = false;
  bool finished_ = false;
  std::filesystem::path path_;
};

/** A wall-clock time as ISO 8601 UTC ("2026-11-10T14:48:54Z"). */
std::string now_iso8601();

}  // namespace paperboat::core
