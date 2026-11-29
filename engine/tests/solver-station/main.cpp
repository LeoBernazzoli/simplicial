// The e2e tests' solver station (web/e2e/solver.test.ts): a spring that is a Model (rig.hpp), so the
// run's solver advances it, plotted on a Scope. x = cos t from rest at x0 = 1.
#include <paperboat/sdk.hpp>

#include "rig.hpp"

int main(int argc, char** argv) {
  static const paperboat::Catalog catalog = paperboat::load_descriptor_file(PAPERBOAT_DESCRIPTOR, rig::registry());
  return paperboat::main({.engine = "solver-station", .catalog = &catalog, .run = {.duration = 20, .speed = 0, .solver = "rk45"}},
                         argc, argv, 8782);
}
