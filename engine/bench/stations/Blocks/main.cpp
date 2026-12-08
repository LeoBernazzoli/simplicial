// The bench's in-repo fixtures' station (block-chain, discrete, special-functions): built-in blocks only. A program so
// its module can be built and run in every host (#257).

#include <paperboat/sdk.hpp>

int main(int argc, char** argv) {
  static const paperboat::Registry registry = paperboat::builtins();
  static const paperboat::Catalog catalog = paperboat::load_descriptor_file(PAPERBOAT_DESCRIPTOR, registry);
  return paperboat::main({.engine = "bench-blocks", .catalog = &catalog}, argc, argv, 51311);
}
