# The Values deprecation reaches a station built against the installed SDK (#329): ctest installs this build into a
# scratch prefix, configures tests/deprecation-station against it (find_package: its headers are -isystem, as for any
# station outside the tree) and compiles each source on its own. A Values block's and a Values Model's
# define_block/define_object warn at the station's own line, naming the class; NumericBlock, NumericModel and a
# values_ports block compile without a word. A warning raised inside the SDK's headers would be dropped there.
foreach(var BUILD_DIR SOURCE_DIR CXX GENERATOR)
  if(NOT DEFINED ${var})
    message(FATAL_ERROR "sdk_deprecation_test.cmake needs BUILD_DIR, SOURCE_DIR, CXX and GENERATOR")
  endif()
endforeach()

set(prefix "${BUILD_DIR}/deprecation-test/sdk")
set(station "${BUILD_DIR}/deprecation-test/station")
file(REMOVE_RECURSE "${BUILD_DIR}/deprecation-test")
set(config_args)
if(DEFINED CONFIG AND NOT CONFIG STREQUAL "")
  list(APPEND config_args --config "${CONFIG}")
endif()
execute_process(COMMAND "${CMAKE_COMMAND}" --install "${BUILD_DIR}" --prefix "${prefix}" ${config_args}
  RESULT_VARIABLE code OUTPUT_VARIABLE out ERROR_VARIABLE err)
if(NOT code EQUAL 0)
  message(FATAL_ERROR "cmake --install failed:\n${out}\n${err}")
endif()
file(GLOB_RECURSE config "${prefix}/PaperboatConfig.cmake")
if(NOT config)
  message(FATAL_ERROR "no PaperboatConfig.cmake under ${prefix}")
endif()
list(GET config 0 config)
get_filename_component(config_dir "${config}" DIRECTORY)

execute_process(
  COMMAND "${CMAKE_COMMAND}" -S "${SOURCE_DIR}" -B "${station}" -G "${GENERATOR}" "-DCMAKE_MAKE_PROGRAM=${MAKE_PROGRAM}" -DCMAKE_BUILD_TYPE=Debug
          "-DCMAKE_CXX_COMPILER=${CXX}" "-DPaperboat_DIR=${config_dir}"
  RESULT_VARIABLE code OUTPUT_VARIABLE out ERROR_VARIABLE err)
if(NOT code EQUAL 0)
  message(FATAL_ERROR "the station doesn't configure against the installed SDK:\n${out}\n${err}")
endif()

set(failures "")
# compile(<target> <what it must say, a regex>... | NONE): what the compiler says about one source
function(compile target)
  execute_process(COMMAND "${CMAKE_COMMAND}" --build "${station}" --target ${target}
    RESULT_VARIABLE code OUTPUT_VARIABLE out ERROR_VARIABLE err)
  set(said "${out}\n${err}")
  if(NOT code EQUAL 0)
    set(failures "${failures}\n  ${target}.cpp doesn't compile:\n${said}" PARENT_SCOPE)
    return()
  endif()
  if(ARGN STREQUAL "NONE")
    if(said MATCHES "warning")
      set(failures "${failures}\n  ${target}.cpp: a warning, wanted none:\n${said}" PARENT_SCOPE)
    endif()
    return()
  endif()
  foreach(want IN LISTS ARGN)
    if(NOT said MATCHES "${want}")
      set(failures "${failures}\n  ${target}.cpp: nothing matches '${want}' in:\n${said}" PARENT_SCOPE)
      return()
    endif()
  endforeach()
endfunction()

compile(values_block "values_block\\.cpp:12:[0-9]+: warning: [^\n]*deprecated" "HalfOnValues" "a Values block: derive it from paperboat::NumericBlock")
compile(values_model "values_model\\.cpp:15:[0-9]+: warning: [^\n]*deprecated" "DecayOnValues" "a Values Model: derive it from paperboat::NumericModel")
compile(numeric NONE)

if(failures)
  message(FATAL_ERROR "the Values deprecation against the installed SDK (#329):${failures}")
endif()
message(STATUS "a Values block and a Values Model warn at the station's line; NumericBlock and NumericModel don't")
