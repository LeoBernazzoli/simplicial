# The installed SDK's version rule (PaperboatConfigVersion.cmake): a station asking for find_package(Paperboat 0.1)
# (every C++ template and Articula export from 0.1) still configures against a newer 0.x SDK, since 0.2's C++ API
# only adds to 0.1's (simplicial#295's review); a newer major or an older SDK refuses. COMPATIBILITY: the value
# engine/CMakeLists.txt passes to write_basic_package_version_file, read from it by the ctest that runs this.
if(NOT DEFINED COMPATIBILITY OR NOT DEFINED OUT)
  message(FATAL_ERROR "sdk_version_test.cmake needs COMPATIBILITY and OUT")
endif()
include(CMakePackageConfigHelpers)
set(failures "")
# check(<installed> <requested> <compatible>)
function(check installed requested expected)
  write_basic_package_version_file("${OUT}/v${installed}.cmake" VERSION ${installed} COMPATIBILITY ${COMPATIBILITY})
  set(PACKAGE_FIND_VERSION ${requested})
  string(REPLACE "." ";" parts "${requested}")
  list(GET parts 0 PACKAGE_FIND_VERSION_MAJOR)
  list(GET parts 1 PACKAGE_FIND_VERSION_MINOR)
  set(PACKAGE_FIND_VERSION_COUNT 2)
  set(PACKAGE_VERSION_COMPATIBLE FALSE)
  include("${OUT}/v${installed}.cmake")
  if(NOT PACKAGE_VERSION_COMPATIBLE STREQUAL expected AND NOT (PACKAGE_VERSION_COMPATIBLE AND expected))
    set(failures "${failures}\n  find_package(Paperboat ${requested}) against ${installed}: ${PACKAGE_VERSION_COMPATIBLE}, wanted ${expected}" PARENT_SCOPE)
  endif()
endfunction()
check(0.2.0 0.1 TRUE)    # a 0.1 station on a 0.2 SDK
check(0.1.8 0.1 TRUE)
check(0.3.1 0.2 TRUE)
check(0.1.8 0.2 FALSE)   # a 0.2 station needs 0.2's additions
check(1.0.0 0.1 FALSE)   # a new major may break it
if(failures)
  message(FATAL_ERROR "the SDK's version rule (${COMPATIBILITY}):${failures}")
endif()
