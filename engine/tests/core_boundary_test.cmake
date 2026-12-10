# The run core builds for WebAssembly (#255): nothing in paperboat_run or paperboat_toolkit reaches the host.
# A source of either, or a header of theirs, that includes a host header fails here, natively, before the
# WebAssembly build would. It reads #include lines only; the link-level half is paperboat_core_tests, which links
# paperboat::run alone, so a run core symbol that needs the host fails its link. FILES: the sources and headers to
# read, separated by "|".
if(NOT DEFINED FILES)
  message(FATAL_ERROR "core_boundary_test.cmake needs FILES")
endif()
string(REPLACE "|" ";" files "${FILES}")
# The host: the toolkit's installers, platform layer, plugin loader and updates; the core's server, session,
# processes, station manager, remote stations, records, hubs, workspace and examples; sockets and the OS.
set(host_headers
  "paperboat/toolkit/(installer|platform|self|update|plugin)\\.hpp"
  "paperboat/core/(server|process|station_manager|remote|record|results|hubs|workspace|examples)\\.hpp"
  "paperboat/sdk\\.hpp"
  "ixwebsocket/" "dlfcn\\.h" "windows\\.h" "unistd\\.h" "sys/[a-z_]+\\.h" "signal\\.h" "csignal" "pwd\\.h" "spawn\\.h")
set(found "")
foreach(file IN LISTS files)
  if(NOT file MATCHES "\\.(cpp|hpp|h)$" OR NOT EXISTS "${file}")
    continue()
  endif()
  file(STRINGS "${file}" includes REGEX "^[ \t]*#[ \t]*include[ \t]*[<\"]")
  foreach(line IN LISTS includes)
    foreach(host IN LISTS host_headers)
      if(line MATCHES "[<\"/]${host}[>\"]?" OR line MATCHES "[<\"]${host}")
        string(APPEND found "\n  ${file}: ${line}")
      endif()
    endforeach()
  endforeach()
endforeach()
if(found)
  message(FATAL_ERROR "the run core includes host headers (the host stays native: ARCHITECTURE.md):${found}")
endif()
