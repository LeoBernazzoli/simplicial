// The toolkit plugin ABI (paperboat/plugin.h, simplicial#412), module side: the test toolkit (plugins/abi.cpp) behind
// plugin_module.cpp, called as a host calls a plugin module, and compared with the same toolkit registered natively.
// Built natively and as WebAssembly (run under Wasmtime with the core tests), so the module's code is checked where it
// runs.
#include <catch2/catch_test_macros.hpp>

#include <cmath>
#include <map>
#include <stop_token>
#include <string>
#include <vector>

#include "paperboat/plugin.h"
#include "paperboat/toolkit/plugin_wire.hpp"
#include "paperboat/toolkit/registry.hpp"

namespace tk = paperboat::toolkit;
namespace wire = paperboat::toolkit::plugin_wire;
using nlohmann::json;

extern "C" void paperboat_plugin_register(tk::Registry& registry);

namespace {

const tk::Registry& native() {
  static const tk::Registry r = [] {
    tk::Registry made;
    paperboat_plugin_register(made);
    return made;
  }();
  return r;
}

// Values compared as the wire writes them (a Value with a Handle alternative has no ==)
std::string bytes(const tk::Values& v) {
  wire::Writer w;
  w.values(v);
  return w.take();
}

std::string result() { return {reinterpret_cast<const char*>(pb_plugin_result()), pb_plugin_result_size()}; }

int32_t make(const std::string& name, const tk::Values& params = {}, const tk::Config& config = {}) {
  wire::Writer w;
  w.text(name);
  w.values(params);
  w.config(config);
  const std::string& b = w.bytes();
  return pb_plugin_make(reinterpret_cast<const uint8_t*>(b.data()), b.size());
}

int32_t call(int32_t handle, int32_t op, const wire::Writer& in = {}) {
  const std::string& b = in.bytes();
  return pb_plugin_call(handle, op, reinterpret_cast<const uint8_t*>(b.data()), b.size());
}

wire::Writer with_context(double t, std::string_view node = "n1", bool minor = false) {
  static const tk::KeySet keys{"KeyA", "KeyB"};
  tk::Context ctx;
  ctx.t = t;
  ctx.dt = 0.01;
  ctx.node = node;
  ctx.minor = minor;
  ctx.keys_down = &keys;
  wire::Writer w;
  w.context(ctx);
  return w;
}

struct Heard {
  std::vector<std::string> logs;
  std::vector<double> progress;
  std::vector<std::string> metrics;
  std::vector<int> states;
  std::vector<std::string> variables;
};

void listen(Heard& heard) {
  pb_plugin_host host{};
  host.user = &heard;
  host.log = [](void* u, const char* level, size_t ls, const char* text, size_t ts) {
    static_cast<Heard*>(u)->logs.push_back(std::string(level, ls) + ": " + std::string(text, ts));
  };
  host.progress = [](void* u, double f) { static_cast<Heard*>(u)->progress.push_back(f); };
  host.metric = [](void* u, const char* s, size_t ss, int32_t has_x, double x, double y, const char* unit, size_t us) {
    static_cast<Heard*>(u)->metrics.push_back(std::string(s, ss) + " " + (has_x ? std::to_string(x) : "-") + " " +
                                              std::to_string(y) + " " + std::string(unit, us));
  };
  host.monitor_state = [](void* u, int32_t state, double, const char*, size_t) {
    static_cast<Heard*>(u)->states.push_back(state);
  };
  host.set_variable = [](void* u, const char* name, size_t ns, const uint8_t* value, size_t vs) -> int32_t {
    wire::Reader r(value, vs);
    static_cast<Heard*>(u)->variables.push_back(std::string(name, ns) + "=" + tk::value_to_text(r.value()));
    return 1;
  };
  pb_plugin_set_host(&host);
}

}  // namespace

TEST_CASE("plugin wire: values, config and a context read back as written") {
  wire::Writer w;
  w.values({{"n", 1.5},
            {"v", tk::Vector{1, -0.0, 3}},
            {"m", tk::Table{{1, 2}, {}, {3}}},
            {"s", "text ü"},
            {"nan", std::nan("")}});
  w.config({{"form", "b"}, {"file", ""}});
  w.u64(0xF0F0F0F0F0F0F0F0u);
  wire::Reader r(w.bytes());
  const tk::Values v = r.values();
  CHECK(v.at("n") == 1.5);
  CHECK(std::get<tk::Vector>(v.at("v")) == tk::Vector{1, -0.0, 3});
  CHECK(std::signbit(std::get<tk::Vector>(v.at("v"))[1]));
  CHECK(std::get<tk::Table>(v.at("m")) == tk::Table{{1, 2}, {}, {3}});
  CHECK(std::get<std::string>(v.at("s")) == "text ü");
  CHECK(std::isnan(std::get<double>(v.at("nan"))));
  CHECK(r.config() == tk::Config{{"form", "b"}, {"file", ""}});
  CHECK(r.u64() == 0xF0F0F0F0F0F0F0F0u);
  CHECK(r.done());

  // a short buffer, an unknown tag and a list longer than the buffer are refused, never read past
  const std::string bytes = w.bytes();
  wire::Reader cut(bytes.data(), bytes.size() - 3);
  (void)cut.values();
  (void)cut.config();
  CHECK_THROWS_AS(cut.u64(), std::invalid_argument);
  const unsigned char bad_tag[] = {1, 0, 0, 0, 1, 0, 0, 0, 'x', 9};
  CHECK_THROWS_AS(wire::Reader(bad_tag, sizeof bad_tag).values(), std::invalid_argument);
  const unsigned char huge[] = {0xff, 0xff, 0xff, 0x7f};
  CHECK_THROWS_AS(wire::Reader(huge, sizeof huge).f64s(), std::invalid_argument);

  // a handle doesn't cross
  wire::Writer h;
  CHECK_THROWS_AS(h.value(tk::make_handle("image", 1)), wire::Unsupported);
}

TEST_CASE("plugin wire: every built-in template's definition reads back as it was") {
  for (const tk::Template* t : tk::builtins().all()) {
    INFO(t->name);
    const json j = wire::template_json(*t);
    const json back = wire::template_json(wire::template_from_json(j));
    for (const char* field : {"name", "def", "config", "extendable", "abstract"})
      CHECK(back.at(field).dump() == j.at(field).dump());
  }
}

TEST_CASE("plugin module: its catalog is the toolkit's templates") {
  REQUIRE(pb_plugin_abi() == PB_PLUGIN_ABI);
  REQUIRE(pb_plugin_catalog() == PB_PLUGIN_OK);
  const json catalog = json::parse(result());
  CHECK(catalog.at("abi") == PB_PLUGIN_ABI);
  json expected = json::array();
  for (const tk::Template* t : native().all()) expected.push_back(wire::template_json(*t));
  CHECK(catalog.at("templates") == expected);
  // what the host learns from it: which make, which check, abstract and extendable
  std::map<std::string, json> by;
  for (const auto& t : catalog.at("templates")) by[t.at("name")] = t;
  CHECK(by.at("abitest/amplify").at("makes") == "block");
  CHECK(by.at("abitest/take").at("makes") == "step");
  CHECK(by.at("abitest/parent").at("makes") == "");
  CHECK(by.at("abitest/parent").at("abstract") == true);
  CHECK(by.at("abitest/tank").at("extendable") == true);
  CHECK(by.at("abitest/tank").at("checks") == true);
  CHECK(by.at("abitest/tank").at("config") == json{{"label", "hi"}});
  CHECK(wire::template_from_json(by.at("abitest/tank")).def.sample_time == "0.1");
}

TEST_CASE("plugin module: a template's check runs in the module") {
  const auto check = [](const tk::BlockDef& def) {
    wire::Writer w;
    w.text("abitest/tank");
    w.text(wire::def_json(def).dump());
    w.config({});
    const std::string& b = w.bytes();
    return pb_plugin_check(reinterpret_cast<const uint8_t*>(b.data()), b.size());
  };
  tk::BlockDef def = native().find("abitest/tank")->def;
  CHECK(check(def) == PB_PLUGIN_OK);
  def.params.clear();
  CHECK(check(def) == PB_PLUGIN_E_FAILED);
  CHECK(std::string(pb_plugin_error()) == "tank needs a param");
}

TEST_CASE("plugin module: a numeric block, through its span ops and its Values ops") {
  const int32_t h = make("abitest/amplify", {{"k", 3.0}});
  REQUIRE(h > 0);
  CHECK(result() == std::string(1, static_cast<char>(PB_PLUGIN_NUMERIC)));

  wire::Writer ports;
  ports.texts({"u"});
  ports.texts({"y"});
  REQUIRE(call(h, PB_OP_SET_PORTS, ports) == PB_PLUGIN_OK);

  wire::Writer in = with_context(0.5);
  in.u64(~uint64_t{0});
  in.f64s(std::vector<double>{2.0});
  in.u32(1);
  REQUIRE(call(h, PB_OP_STEP_INTO, in) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).f64s() == std::vector<double>{6.0});

  // unwired: the block sees it so
  wire::Writer unwired = with_context(0.5);
  unwired.u64(0);
  unwired.f64s(std::vector<double>{2.0});
  unwired.u32(1);
  REQUIRE(call(h, PB_OP_STEP_INTO, unwired) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).f64s() == std::vector<double>{0.0});

  wire::Writer k;
  k.text("k");
  k.f64(-2);
  REQUIRE(call(h, PB_OP_SET_PARAM, k) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).u8() == 1);

  // its Values form: NumericBlock's own step over the ports it was given
  wire::Writer step = with_context(1.0);
  step.values({{"u", 4.0}});
  REQUIRE(call(h, PB_OP_STEP, step) == PB_PLUGIN_OK);
  CHECK(bytes(wire::Reader(result()).values()) == bytes({{"y", -8.0}}));

  wire::Writer count;
  count.u32(1);
  REQUIRE(call(h, PB_OP_OUTPUTS_INTO, count) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).f64s() == std::vector<double>{-8.0});

  wire::Writer zc = with_context(1.0);
  zc.f64s(std::vector<double>{1.0});
  zc.u32(1);
  REQUIRE(call(h, PB_OP_ZERO_CROSSINGS_INTO, zc) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).f64s() == std::vector<double>{-3.0});
  REQUIRE(call(h, PB_OP_ZERO_CROSSING_COUNT) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).u32() == 1);

  wire::Writer of = with_context(1.0);
  of.u64(~uint64_t{0});
  of.f64s(std::vector<double>{0.5});
  of.u32(1);
  REQUIRE(call(h, PB_OP_OUTPUTS_FOR_INTO, of) == PB_PLUGIN_OK);
  const std::string of_result = result();
  wire::Reader ofr(of_result);
  CHECK(ofr.u8() == 1);
  CHECK(ofr.f64s() == std::vector<double>{-1.0});

  REQUIRE(call(h, PB_OP_FEEDTHROUGH) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).u8() == 1);
  CHECK(pb_plugin_drop(h) == PB_PLUGIN_OK);
  CHECK(pb_plugin_drop(h) == PB_PLUGIN_E_NOT_FOUND);
  CHECK(call(h, PB_OP_OUTPUTS) == PB_PLUGIN_E_NOT_FOUND);
}

TEST_CASE("plugin module: a Values block gives what the same block gives natively, and its context reaches the host") {
  Heard heard;
  listen(heard);
  const tk::Values params{{"a", 2.0}};
  const tk::Config config{{"label", "tank"}};
  const int32_t h = make("abitest/tank", params, config);
  REQUIRE(h > 0);
  CHECK(result() == std::string(1, static_cast<char>(PB_PLUGIN_BLOCK)));
  auto here = native().find("abitest/tank")->make(params, config);

  wire::Writer set;
  set.f64s(std::vector<double>{1.5});
  REQUIRE(call(h, PB_OP_SET_STATE, set) == PB_PLUGIN_OK);
  here->set_state({1.5});

  wire::Writer step = with_context(2.0, "int-1", true);
  step.values({{"u", 1.0}});
  REQUIRE(call(h, PB_OP_STEP, step) == PB_PLUGIN_OK);
  const tk::Values out = wire::Reader(result()).values();
  tk::Context ctx;
  ctx.t = 2.0;
  const tk::KeySet keys{"KeyA", "KeyB"};
  ctx.keys_down = &keys;
  CHECK(bytes(out) == bytes(here->step(ctx, {{"u", 1.0}})));
  CHECK(std::get<std::string>(out.at("label")) == "tank");
  CHECK(out.at("keys") == 2.0);
  CHECK(out.at("stopped") == 0.0);
  CHECK(heard.logs == std::vector<std::string>{"debug: at int-1"});
  CHECK(heard.progress == std::vector<double>{0.2});
  CHECK(heard.metrics == std::vector<std::string>{"y 2.000000 1.500000 m"});
  CHECK(heard.states == std::vector<int>{2});
  CHECK(heard.variables == std::vector<std::string>{"last=1.5"});

  wire::Writer deriv = with_context(2.0);
  deriv.values({{"u", 3.0}});
  REQUIRE(call(h, PB_OP_DERIVATIVES, deriv) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).f64s() == std::vector<double>{6.0});
  REQUIRE(call(h, PB_OP_STATES) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).u32() == 1);
  REQUIRE(call(h, PB_OP_STATE) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).f64s() == std::vector<double>{1.5});
  REQUIRE(call(h, PB_OP_FEEDTHROUGH) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).u8() == 0);
  REQUIRE(call(h, PB_OP_INTEGRATED) == PB_PLUGIN_OK);
  wire::Writer zc = with_context(2.0);
  zc.values({});
  REQUIRE(call(h, PB_OP_ZERO_CROSSINGS, zc) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).f64s() == std::vector<double>{0.5});
  wire::Writer t;
  t.f64(2.5);
  REQUIRE(call(h, PB_OP_NEXT_BREAKPOINT, t) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).f64() == 3.0);
  wire::Writer lin;
  lin.values({});
  REQUIRE(call(h, PB_OP_LINEARIZE, lin) == PB_PLUGIN_OK);
  const std::string lin_result = result();
  wire::Reader lr(lin_result);
  REQUIRE(lr.u8() == 1);
  CHECK(lr.texts() == std::vector<std::string>{"u"});
  CHECK(lr.texts() == std::vector<std::string>{"y"});
  CHECK(lr.u32() == 1);
  CHECK(lr.f64s() == std::vector<double>{0});
  CHECK(lr.f64s() == std::vector<double>{2});

  // a stop asked for before the call is seen in it
  wire::Writer stopping;
  {
    tk::Context c;
    std::stop_source s;
    s.request_stop();
    c.stop = s.get_token();
    stopping.context(c);
  }
  stopping.values({});
  REQUIRE(call(h, PB_OP_STEP, stopping) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).values().at("stopped") == 1.0);

  // the toolkit's throw is a failure with its message, and the instance lives on
  wire::Writer boom = with_context(4.0);
  boom.values({{"say", "throw"}});
  CHECK(call(h, PB_OP_STEP, boom) == PB_PLUGIN_E_FAILED);
  CHECK(std::string(pb_plugin_error()).starts_with("told to throw at t = 4"));
  CHECK(call(h, PB_OP_OUTPUTS) == PB_PLUGIN_OK);
  CHECK(std::string(pb_plugin_error()).empty());

  // a step's op on a block, a span op on a Values block, and an op that isn't one
  CHECK(call(h, PB_OP_TICK) == PB_PLUGIN_E_UNSUPPORTED);
  CHECK(call(h, PB_OP_STEP_INTO) == PB_PLUGIN_E_UNSUPPORTED);
  CHECK(call(h, 999) == PB_PLUGIN_E_UNSUPPORTED);
  // input that ends too soon is the host's mistake, not the toolkit's
  wire::Writer cut;
  cut.f64(1);
  CHECK(call(h, PB_OP_STEP, cut) == PB_PLUGIN_E_ARGUMENT);
  CHECK(pb_plugin_drop(h) == PB_PLUGIN_OK);
  pb_plugin_set_host(nullptr);
}

TEST_CASE("plugin module: a step enters, ticks and leaves as natively") {
  const int32_t h = make("abitest/take");
  REQUIRE(h > 0);
  CHECK(result() == std::string(1, static_cast<char>(PB_PLUGIN_STEP)));
  wire::Writer enter = with_context(0);
  enter.values({{"x", 7.0}});
  REQUIRE(call(h, PB_OP_ENTER, enter) == PB_PLUGIN_OK);
  std::vector<std::string> left;
  for (int i = 0; i < 2; ++i) {
    wire::Writer tick = with_context(i);
    tick.values({});
    REQUIRE(call(h, PB_OP_TICK, tick) == PB_PLUGIN_OK);
    left.push_back(wire::Reader(result()).text());
  }
  CHECK(left == std::vector<std::string>{"", "out"});
  REQUIRE(call(h, PB_OP_STEP_OUTPUTS) == PB_PLUGIN_OK);
  CHECK(bytes(wire::Reader(result()).values()) == bytes({{"took", 7.0}}));
  REQUIRE(call(h, PB_OP_STEP_FLAGS) == PB_PLUGIN_OK);
  CHECK(wire::Reader(result()).u8() == (1 | 8));  // may_start, shared
  CHECK(call(h, PB_OP_STEP) == PB_PLUGIN_E_UNSUPPORTED);
  CHECK(pb_plugin_drop(h) == PB_PLUGIN_OK);
}

TEST_CASE("plugin module: what ABI 1 can't carry, and what isn't there, is refused naming it") {
  const int32_t h = make("abitest/image");
  REQUIRE(h > 0);
  wire::Writer step = with_context(0);
  step.values({});
  CHECK(call(h, PB_OP_STEP, step) == PB_PLUGIN_E_UNSUPPORTED);
  CHECK(std::string(pb_plugin_error()).find("handle (image)") != std::string::npos);
  CHECK(pb_plugin_drop(h) == PB_PLUGIN_OK);

  // a handle going in
  wire::Writer in = with_context(0);
  CHECK_THROWS_AS(in.values({{"u", tk::make_handle("image", 1)}}), wire::Unsupported);

  CHECK(make("abitest/nope") == PB_PLUGIN_E_ARGUMENT);
  CHECK(std::string(pb_plugin_error()) == "no template \"abitest/nope\" in this plugin");
  CHECK(make("abitest/parent") == PB_PLUGIN_E_ARGUMENT);
  const uint8_t junk[] = {5, 0, 0, 0, 'a'};
  CHECK(pb_plugin_make(junk, sizeof junk) == PB_PLUGIN_E_ARGUMENT);
}
