// A station whose object writes to stdout by itself while it runs, as an FMU's runtime does
// (#254), and before paperboat::main (#302): `--run` must still print only the protocol's JSON lines (core_test.cpp).
#include <cstdio>
#include <cstdlib>
#include <iostream>

#include <paperboat/sdk.hpp>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <unistd.h>
#endif

namespace tk = paperboat::toolkit;

namespace {

struct Chatty final : tk::StationObject {
  explicit Chatty(const tk::Values&) {
    std::printf("LOG_SOLVER | info | made\n");
#if !defined(_WIN32)
    // a helper it leaves running, its stdout and stderr elsewhere: it must not hold the run's stdout open
    if (std::system("sleep 3 < /dev/null > /dev/null 2>&1 &") != 0) std::perror("system");
#endif
  }
  tk::Values read() const override { return {{"t", t}}; }
  void step(const tk::Context& ctx, const tk::Values&) override {
    t = ctx.t + ctx.dt;
    std::printf("LOG_SOLVER | info | CVODE at t = %g\n", t);  // C's stdout
    std::cout << "a C++ library's line" << std::endl;          // C++'s
    const char raw[] = "a raw write to descriptor 1\n";  // no stream at all
#if defined(_WIN32)
    DWORD wrote = 0;
    WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), raw, sizeof raw - 1, &wrote, nullptr);
#else
    if (::write(1, raw, sizeof raw - 1) < 0) std::perror("write");
#endif
  }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  double t = 0;
};

// A library's static constructor that prints as the process starts, before main() (#302)
const bool printed_early = [] {
  std::printf("a static constructor's line\n");
  return true;
}();

}  // namespace

int main(int argc, char** argv) {
  std::printf("NOISY before paperboat::main\n");  // the station's own main(), before the SDK's (#302)
  std::cout << "and its C++ line" << std::endl;
  static const tk::Registry registry = [] {
    tk::Registry r = tk::builtins();
    r.add(tk::define_object<Chatty>(
        "chatty",
        {.type = "chatty",
         .label = "Chatty",
         .role = "body",
         .props = {},
         .links = {},
         .block = tk::BlockDef{.type = "chatty", .label = "Chatty", .kind = tk::Kind::Source, .outputs = {{"t"}}}}));
    return r;
  }();
  static const paperboat::Catalog catalog = paperboat::load_descriptor(R"(domain = "chatty"
import = ["base", "board"]
[station]
objects = [{ id = "chatty-1", type = "chatty" }]
[graph]
nodes = [{ id = "chatty-1", type = "chatty", pos = [0, 0] }, { id = "show", type = "display", pos = [300, 0] }]
edges = [{ from = ["chatty-1", "t"], to = ["show", "in"] }]
)",
                                                                       registry);
  return paperboat::main({.engine = "chatty-station", .catalog = &catalog, .run = {.dt = 0.01, .duration = 0.05}}, argc,
                         argv, 8783);
}
