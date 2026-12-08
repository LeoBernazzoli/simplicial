// The parity fixtures' own station (#257): its objects are domain/parity.cpp.

#include <paperboat/sdk.hpp>

#include "domain/parity.hpp"

int main(int argc, char** argv) {
  static const paperboat::Registry registry = [] {
    paperboat::Registry r = paperboat::builtins();
    parity::register_parity(r);
    return r;
  }();
  static const paperboat::Catalog catalog = paperboat::load_descriptor_file(PAPERBOAT_DESCRIPTOR, registry);
  return paperboat::main({.engine = "parity", .catalog = &catalog}, argc, argv, 51311);
}
