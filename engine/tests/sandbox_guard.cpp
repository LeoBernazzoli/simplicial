// The engine's tests write a Paperboat home (its examples cache, stations) and start paperboatd and podman: never the
// user's own. Run directly or by ctest, they refuse to start unless scripts/sandbox.sh --check passes
// (scripts/test.sh puts them in a sandbox of their own).
#include <catch2/reporters/catch_reporter_event_listener.hpp>
#include <catch2/reporters/catch_reporter_registrars.hpp>

#include <cstdio>
#include <cstdlib>

namespace {
struct SandboxGuard : Catch::EventListenerBase {
  using EventListenerBase::EventListenerBase;
  void testRunStarting(Catch::TestRunInfo const&) override {  // not on --list-tests: ctest's discovery runs anywhere
#ifndef _WIN32
    if (std::system("'" SIMPLICIAL_SANDBOX "' --check") == 0) return;
    std::fputs("paperboat_tests: not in a sandbox: run scripts/test.sh\n", stderr);
    std::exit(2);
#endif
  }
};
}  // namespace

CATCH_REGISTER_LISTENER(SandboxGuard)
