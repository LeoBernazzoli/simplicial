// The station ABI (paperboat/system.h, #256), called as a host calls it: a station's systems (f, g, names, the
// matrices of a linear one) and its runs a step at a time, with the engine's own run's bits.
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>

#include <cmath>
#include <cstring>
#include <functional>
#include <span>
#include <stdexcept>
#include <stop_token>
#include <string>
#include <string_view>
#include <vector>

#include "paperboat/core/executor.hpp"
#include "paperboat/core/page.hpp"
#include "paperboat/core/run.hpp"
#include "paperboat/core/sample.hpp"
#include "paperboat/core/system.hpp"
#include "paperboat/system.h"
#include "rig.hpp"

namespace core = paperboat::core;
namespace tk = paperboat::toolkit;
using core::json;

namespace {

// A tank: x' = (u − x)/tau, outputs x, y = x + d·u (feedthrough) and u.
struct Tank final : tk::Model {
  explicit Tank(const tk::Values& p)
      : Model({tk::get_or(p, "x0")}), tau(tk::get_or(p, "tau", 1)), d(tk::get_or(p, "d")) {}
  tk::solve::State derivatives(double, const tk::solve::State& x, const tk::Values& in) const override {
    return {(tk::get_or(in, "u") - x[0]) / tau};
  }
  tk::Values outputs(double, const tk::solve::State& x, const tk::Values& in) const override {
    const double u = tk::get_or(in, "u");
    return {{"x", x[0]}, {"y", x[0] + d * u}, {"u", u}};
  }
  bool feedthrough() const override { return d != 0; }
  std::vector<tk::StateDef> states() const override { return {{.id = "level", .unit = "m"}}; }
  std::optional<tk::LinearModel> linear() const override {
    return tk::LinearModel{.inputs = {"u"},
                           .outputs = {"x", "y", "u"},
                           .states = 1,
                           .A = {-1 / tau},
                           .B = {1 / tau},
                           .C = {1, 1, 0},
                           .D = {0, d, 1}};
  }
  tk::Values read() const override { return {{"x", x()[0]}}; }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  double tau, d;
};

// A hybrid Model that also says it is linear: x' = −x, d = [latched]. Its event (x = 0.5) latches d; at t < 0
// the event fails after changing d and x, as an event iteration that doesn't settle.
struct Latch final : tk::Model {
  explicit Latch(const tk::Values&) : Model({1.0}) { discrete() = {0.0}; }
  tk::solve::State derivatives(double, const tk::solve::State& x, const tk::Values&) const override { return {-x[0]}; }
  tk::solve::State events(double, const tk::solve::State& x, const tk::Values&) const override { return {x[0] - 0.5}; }
  void on_event(std::size_t, double t, tk::solve::State& x, const tk::Values&) override {
    discrete()[0] = 1;
    x[0] = 7;
    if (t < 0) throw std::runtime_error("no settling");
  }
  std::optional<tk::LinearModel> linear() const override {
    return tk::LinearModel{.inputs = {}, .outputs = {"x"}, .states = 1, .A = {-1}, .B = {}, .C = {1}, .D = {}};
  }
  tk::Values read() const override { return {{"x", x()[0]}}; }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
};

// A hybrid Model whose events break the contract (the review of #284): event 0 grows d (and so fails the ABI's
// size check), event 1 changes d and throws something that is not a std::exception.
struct Grower final : tk::Model {
  explicit Grower(const tk::Values&) : Model({1.0}) { discrete() = {3.0}; }
  tk::solve::State derivatives(double, const tk::solve::State&, const tk::Values&) const override { return {0.0}; }
  tk::solve::State events(double, const tk::solve::State& x, const tk::Values&) const override { return {x[0], x[0]}; }
  void on_event(std::size_t which, double, tk::solve::State& x, const tk::Values&) override {
    x[0] = 7;
    if (which == 0) {
      discrete().push_back(9);
      return;
    }
    discrete()[0] = 5;
    throw 42;
  }
  tk::Values read() const override { return {{"x", x()[0]}}; }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
};

// The tank and rig::CountingBall on numbers (#258): the ABI hands them its arrays as they are.
struct NumericTank final : tk::NumericModel {
  explicit NumericTank(const tk::Values& p)
      : NumericModel({tk::get_or(p, "x0")}), tau(tk::get_or(p, "tau", 1)), d(tk::get_or(p, "d")) {}
  void derivatives_into(double, std::span<const double> x, std::span<const double> u,
                        std::span<double> dx) const override {
    dx[0] = (u[0] - x[0]) / tau;
  }
  void outputs_into(double, std::span<const double> x, std::span<const double> u, std::span<double> y) const override {
    y[0] = x[0];
    y[1] = x[0] + d * u[0];
    y[2] = u[0];
  }
  bool feedthrough() const override { return d != 0; }
  std::vector<tk::StateDef> states() const override { return {{.id = "level", .unit = "m"}}; }
  std::optional<tk::LinearModel> linear() const override {
    return tk::LinearModel{.inputs = {"u"},
                           .outputs = {"x", "y", "u"},
                           .states = 1,
                           .A = {-1 / tau},
                           .B = {1 / tau},
                           .C = {1, 1, 0},
                           .D = {0, d, 1}};
  }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  double tau, d;
};

struct NumericCountingBall final : tk::NumericModel {
  explicit NumericCountingBall(const tk::Values& p)
      : NumericModel({tk::get_or(p, "h0", 1), 0.0}), e(tk::get_or(p, "e", 0.8)), stop(tk::get_or(p, "stop", 1e9)) {
    discrete() = {0.0};
  }
  void derivatives_into(double, std::span<const double> s, std::span<const double>,
                        std::span<double> dx) const override {
    dx[0] = s[1];
    dx[1] = d()[0] >= stop ? 0.0 : -9.81;
  }
  void outputs_into(double, std::span<const double> s, std::span<const double>, std::span<double> y) const override {
    y[0] = s[0];
    y[1] = s[1];
    y[2] = d()[0];
  }
  std::size_t event_count() const override { return 1; }
  void events_into(double, std::span<const double> s, std::span<const double>, std::span<double> g) const override {
    g[0] = s[0];
  }
  void take_event(std::size_t, double t, std::span<double> s, std::span<const double>) override {
    if (s[1] >= 0) return;
    s[0] = 0.0;
    s[1] = -e * s[1];
    discrete()[0] += 1;
    if (t < 0) throw std::runtime_error("no settling");  // after changing x and d
  }
  std::vector<tk::StateDef> discrete_states() const override { return {{.id = "bounces"}}; }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  double e, stop;
};

const tk::Registry& registry() {
  static const tk::Registry r = [] {
    tk::Registry out = rig::registry();
    out.add(tk::define_object<Tank>(
        "rig", {.type = "tank",
                .label = "Tank",
                .props = {{.id = "x0", .default_value = 0, .unit = "m"},
                          {.id = "tau", .default_value = 1, .unit = "s"},
                          {.id = "d", .default_value = 0},
                          {.id = "label", .type = "text", .default_text = "a tank"}},
                .block = tk::BlockDef{
                    .type = "tank",
                    .label = "Tank",
                    .kind = tk::Kind::Source,
                    .inputs = {{.id = "u", .unit = "m"}},
                    .outputs = {{.id = "x", .unit = "m"}, {.id = "y", .unit = "m"}, {.id = "u", .unit = "m"}}}}));
    out.add(tk::define_object<NumericTank>(
        "rig", {.type = "numeric-tank",
                .label = "Tank",
                .props = {{.id = "x0", .default_value = 0, .unit = "m"},
                          {.id = "tau", .default_value = 1, .unit = "s"},
                          {.id = "d", .default_value = 0},
                          {.id = "label", .type = "text", .default_text = "a tank"}},
                .block = tk::BlockDef{
                    .type = "numeric-tank",
                    .label = "Tank",
                    .kind = tk::Kind::Source,
                    .inputs = {{.id = "u", .unit = "m"}},
                    .outputs = {{.id = "x", .unit = "m"}, {.id = "y", .unit = "m"}, {.id = "u", .unit = "m"}}}}));
    out.add(
        tk::define_object<NumericCountingBall>("rig", {.type = "numeric-counting-ball",
                                                       .label = "Ball",
                                                       .props = {{.id = "h0", .default_value = 1},
                                                                 {.id = "e", .default_value = 0.8},
                                                                 {.id = "stop", .default_value = 1e9}},
                                                       .block = tk::BlockDef{.type = "numeric-counting-ball",
                                                                             .label = "Ball",
                                                                             .kind = tk::Kind::Source,
                                                                             .outputs = {{"h"}, {"v"}, {"bounces"}}}}));
    out.add(tk::define_object<Grower>(
        "rig",
        {.type = "grower",
         .label = "Grower",
         .block = tk::BlockDef{.type = "grower", .label = "Grower", .kind = tk::Kind::Source, .outputs = {{"x"}}}}));
    out.add(tk::define_object<Latch>(
        "rig",
        {.type = "latch",
         .label = "Latch",
         .block = tk::BlockDef{.type = "latch", .label = "Latch", .kind = tk::Kind::Source, .outputs = {{"x"}}}}));
    return out;
  }();
  return r;
}

constexpr std::string_view kDescriptor =
    "domain = \"rig\"\nimport = [\"base\", \"math\", \"signal\", \"continuous\", \"step\", \"board\"]\n";

// The station pb_open gives: the descriptor handed in, on the tests' registry. A fresh ABI per test.
struct Open {
  Open() {
    core::close_system();
    core::set_system_opener([this](std::string_view descriptor) -> const core::Station& {
      catalog = tk::load_descriptor(descriptor, registry());
      station = {.engine = "rig",
                 .catalog = &catalog,
                 .run = {.dt = 0.01, .duration = 1, .emit_every = 3, .real_time = false}};
      return station;
    });
    REQUIRE(pb_open(kDescriptor.data(), kDescriptor.size()) == PB_OK);
  }
  ~Open() {
    core::close_system();
    pb_set_host_input(nullptr, nullptr);
    pb_set_page_host(nullptr, nullptr, nullptr, nullptr);
  }
  tk::Catalog catalog;
  core::Station station;
};

int32_t system_of(std::string_view type, std::string_view props = "") {
  return pb_system_new(type.data(), type.size(), props.data(), props.size());
}

std::string text(const char* s) { return s ? s : "(null)"; }

int32_t flow(const json& graph, const json& station, const json& settings = nullptr) {
  const std::string g = graph.dump(), s = station.is_null() ? "" : station.dump(),
                    set = settings.is_null() ? "" : settings.dump();
  return pb_run_flow(g.data(), g.size(), s.data(), s.size(), nullptr, 0, set.data(), set.size());
}

json node(const std::string& id, const std::string& type, json params = json::object()) {
  return {{"id", id}, {"type", type}, {"params", std::move(params)}};
}
json wire(const std::string& a, const std::string& ap, const std::string& b, const std::string& bp) {
  return {{"from", {a, ap}}, {"to", {b, bp}}};
}

std::vector<json> lines(const char* text) {
  std::vector<json> out;
  std::string_view rest = text;
  while (!rest.empty()) {
    const auto end = rest.find('\n');
    out.push_back(json::parse(rest.substr(0, end)));
    rest.remove_prefix(end == std::string_view::npos ? rest.size() : end + 1);
  }
  return out;
}

}  // namespace

TEST_CASE("the ABI's version, and a station opened once from the descriptor the host hands in") {
  core::close_system();
  CHECK(pb_abi() == PB_SYSTEM_ABI);
  CHECK(system_of("tank") == PB_E_STATE);
  CHECK(text(pb_error()).find("pb_open") != std::string::npos);
  Open open;
  CHECK(pb_open(kDescriptor.data(), kDescriptor.size()) == PB_E_STATE);
  void* p = pb_alloc(16);
  CHECK(p != nullptr);
  pb_free(p);
}

TEST_CASE("a system: its states, inputs, outputs and parameters by name and unit, its start, f and g") {
  Open open;
  const int32_t s = system_of("tank", R"({"x0": 0.5, "tau": 2, "d": 0.25})");
  REQUIRE(s > 0);
  CHECK(pb_error() == std::string());
  CHECK(pb_system_count(s, PB_STATES) == 1);
  CHECK(text(pb_system_name(s, PB_STATES, 0)) == "level");
  CHECK(text(pb_system_unit(s, PB_STATES, 0)) == "m");
  CHECK(pb_system_count(s, PB_INPUTS) == 1);
  CHECK(text(pb_system_name(s, PB_INPUTS, 0)) == "u");
  REQUIRE(pb_system_count(s, PB_OUTPUTS) == 3);
  CHECK(text(pb_system_name(s, PB_OUTPUTS, 1)) == "y");
  // the number props, in order: the text one is not a parameter
  REQUIRE(pb_system_count(s, PB_PARAMETERS) == 3);
  CHECK(text(pb_system_name(s, PB_PARAMETERS, 1)) == "tau");
  CHECK(text(pb_system_unit(s, PB_PARAMETERS, 1)) == "s");
  CHECK(text(pb_system_unit(s, PB_PARAMETERS, 2)).empty());
  double p[3];
  REQUIRE(pb_system_parameters(s, p) == PB_OK);
  CHECK((p[0] == 0.5 && p[1] == 2 && p[2] == 0.25));
  double x0 = 0;
  REQUIRE(pb_system_start(s, &x0) == PB_OK);
  CHECK(x0 == 0.5);

  // f and g are the Model's own, bit for bit
  const Tank tank({{"x0", 0.5}, {"tau", 2.0}, {"d", 0.25}});
  const double x = 0.3, u = 0.9;
  double dx = 0, y[3] = {};
  REQUIRE(pb_system_f(s, 0.1, &x, &u, &dx) == PB_OK);
  CHECK(dx == tank.derivatives(0.1, {x}, {{"u", u}})[0]);
  REQUIRE(pb_system_g(s, 0.1, &x, &u, y) == PB_OK);
  CHECK(y[0] == x);
  CHECK(y[1] == x + 0.25 * u);
  CHECK(y[2] == u);
  REQUIRE(pb_system_free(s) == PB_OK);
  CHECK(pb_system_free(s) == PB_E_NOT_FOUND);
}

TEST_CASE("a system without feedthrough gets no inputs for g, as a run gives none") {
  Open open;
  const int32_t s = system_of("tank");  // d = 0
  const double x = 0.3, u = 0.9;
  double y[3] = {};
  REQUIRE(pb_system_g(s, 0, &x, &u, y) == PB_OK);
  CHECK(y[2] == 0.0);
}

TEST_CASE("a linear system gives its matrices exactly; another kind is an ODE") {
  Open open;
  const int32_t s = system_of("tank", R"({"tau": 4, "d": 0.5})");
  CHECK(pb_system_kind(s) == PB_KIND_LINEAR);
  double A = 0, B = 0, C[3] = {}, D[3] = {};
  REQUIRE(pb_system_matrices(s, &A, &B, C, D) == PB_OK);
  CHECK((A == -0.25 && B == 0.25));
  CHECK((C[0] == 1 && C[1] == 1 && C[2] == 0));
  CHECK((D[0] == 0 && D[1] == 0.5 && D[2] == 1));
  const int32_t spring = system_of("spring");
  CHECK(pb_system_kind(spring) == PB_KIND_ODE);
  CHECK(pb_system_matrices(spring, &A, &B, C, D) == PB_E_ARGUMENT);
  CHECK(text(pb_system_name(spring, PB_STATES, 1)) == "x2");  // the default names
}

TEST_CASE(
    "a hybrid system: its discrete state, got and set, its events, and an event changing x and d (articula#183)") {
  Open open;
  const int32_t s = system_of("counting-ball", R"({"h0": 2, "e": 0.5, "stop": 1})");
  REQUIRE(s > 0);
  CHECK(pb_system_count(s, PB_STATES) == 2);  // x only
  CHECK(pb_system_count(s, PB_DISCRETE) == 1);
  CHECK(pb_system_count(s, PB_EVENTS) == 1);
  CHECK(text(pb_system_name(s, PB_DISCRETE, 0)) == "bounces");
  CHECK(text(pb_system_unit(s, PB_DISCRETE, 0)).empty());
  CHECK(pb_system_name(s, PB_EVENTS, 0) == nullptr);  // event functions have no names
  CHECK(pb_system_kind(s) == PB_KIND_ODE);
  double d = -1;
  REQUIRE(pb_system_discrete(s, &d) == PB_OK);
  CHECK(d == 0);
  // the events at the start: the height
  double x[2] = {2, 0}, ev = 0;
  REQUIRE(pb_system_events(s, 0, x, nullptr, &ev) == PB_OK);
  CHECK(ev == 2);
  // a bounce: x changed in place, d counted inside the system
  double at_floor[2] = {0, -4};
  REQUIRE(pb_system_event(s, 0, 0.6, at_floor, nullptr) == PB_OK);
  CHECK((at_floor[0] == 0 && at_floor[1] == 2));
  REQUIRE(pb_system_discrete(s, &d) == PB_OK);
  CHECK(d == 1);
  // f reads d: past `stop` bounces, no gravity
  double dx[2] = {};
  REQUIRE(pb_system_f(s, 0, at_floor, nullptr, dx) == PB_OK);
  CHECK((dx[0] == 2 && dx[1] == 0));
  // set and get back, as a host restoring a saved state
  const double zero = 0;
  REQUIRE(pb_system_set_discrete(s, &zero) == PB_OK);
  REQUIRE(pb_system_discrete(s, &d) == PB_OK);
  CHECK(d == 0);
  REQUIRE(pb_system_f(s, 0, at_floor, nullptr, dx) == PB_OK);
  CHECK(dx[1] == -9.81);
  // refusals
  CHECK(pb_system_event(s, 1, 0, at_floor, nullptr) == PB_E_ARGUMENT);
  CHECK(pb_system_event(s, -1, 0, at_floor, nullptr) == PB_E_ARGUMENT);
  CHECK(pb_system_set_discrete(s, nullptr) == PB_E_ARGUMENT);
  // a system without them: none, and nothing to write
  const int32_t spring = system_of("spring");
  CHECK(pb_system_count(spring, PB_DISCRETE) == 0);
  CHECK(pb_system_count(spring, PB_EVENTS) == 0);
  CHECK(pb_system_discrete(spring, nullptr) == PB_OK);
  const double force = 0;
  CHECK(pb_system_events(spring, 0, x, &force, nullptr) == PB_OK);
  CHECK(pb_system_event(spring, 0, 0, x, &force) == PB_E_ARGUMENT);
  CHECK(pb_system_events(spring, 0, x, nullptr, nullptr) == PB_E_ARGUMENT);  // u always goes in
}

TEST_CASE("a hybrid system is never linear, and a failed event leaves x and its discrete state as they were") {
  Open open;
  const int32_t s = system_of("latch");
  REQUIRE(s > 0);
  CHECK(pb_system_count(s, PB_EVENTS) == 1);
  CHECK(pb_system_kind(s) == PB_KIND_ODE);  // linear() given, but it has events
  double A = 0, C = 0;
  CHECK(pb_system_matrices(s, &A, nullptr, &C, nullptr) == PB_E_UNSUPPORTED);
  double x = 0.5, d = -1;
  CHECK(pb_system_event(s, 0, -1, &x, nullptr) == PB_E_FAILED);
  CHECK(text(pb_error()).find("no settling") != std::string::npos);
  CHECK(x == 0.5);
  REQUIRE(pb_system_discrete(s, &d) == PB_OK);
  CHECK(d == 0);
  REQUIRE(pb_system_event(s, 0, 1, &x, nullptr) == PB_OK);
  CHECK(x == 7);
  REQUIRE(pb_system_discrete(s, &d) == PB_OK);
  CHECK(d == 1);
}

TEST_CASE("an event that resizes the discrete state, or throws what isn't a std::exception, leaves it as it was") {
  Open open;
  const int32_t s = system_of("grower");
  REQUIRE(s > 0);
  REQUIRE(pb_system_count(s, PB_DISCRETE) == 1);
  double x = 1;
  CHECK(pb_system_event(s, 0, 0, &x, nullptr) == PB_E_FAILED);  // d grew to 2
  CHECK(text(pb_error()).find("discrete states") != std::string::npos);
  CHECK(x == 1);
  double d[2] = {-1, -1};  // the host's buffer holds PB_DISCRETE values; d[1] stands for what comes after it
  REQUIRE(pb_system_discrete(s, d) == PB_OK);
  CHECK(d[0] == 3);
  CHECK(d[1] == -1);  // nothing written past PB_DISCRETE
  const double back = 4;
  CHECK(pb_system_set_discrete(s, &back) == PB_OK);  // its size as it was: the host can still set it
  CHECK(pb_system_event(s, 1, 0, &x, nullptr) == PB_E_FAILED);  // changes d, then throws 42
  CHECK(text(pb_error()).find("failed") != std::string::npos);
  CHECK(x == 1);
  REQUIRE(pb_system_discrete(s, d) == PB_OK);
  CHECK(d[0] == 4);
  CHECK(d[1] == -1);
}

TEST_CASE(
    "a NumericModel's system gives the bits of the same Model on Values, its arrays crossing as they are (#258)") {
  Open open;
  for (const char* props : {R"({"x0": 0.5, "tau": 2, "d": 0.25})", R"({"x0": 0.5, "tau": 2})"}) {
    const int32_t a = system_of("tank", props), b = system_of("numeric-tank", props);
    REQUIRE((a > 0 && b > 0));
    CHECK(pb_system_kind(b) == PB_KIND_LINEAR);
    const double x = 0.3, u = 0.9;
    double dxa = 0, dxb = 1, ya[3] = {}, yb[3] = {1, 1, 1};
    REQUIRE(pb_system_f(a, 0.1, &x, &u, &dxa) == PB_OK);
    REQUIRE(pb_system_f(b, 0.1, &x, &u, &dxb) == PB_OK);
    CHECK(dxa == dxb);
    REQUIRE(pb_system_g(a, 0.1, &x, &u, ya) == PB_OK);
    REQUIRE(pb_system_g(b, 0.1, &x, &u, yb) == PB_OK);
    CHECK((ya[0] == yb[0] && ya[1] == yb[1] && ya[2] == yb[2]));  // without feedthrough, u reads 0 in both
    CHECK(pb_system_f(b, 0, &x, nullptr, &dxb) == PB_E_ARGUMENT);  // u is required, as before
    // a run of each, step by step
    const int32_t ra = pb_run_system(a, R"({"solver": "rk4"})", 17), rb = pb_run_system(b, R"({"solver": "rk4"})", 17);
    const double times[] = {0, 0.5, 1}, values[] = {0, 1, 0.25};
    REQUIRE(pb_run_table(ra, 0, times, values, 3, PB_TABLE_LINEAR) == PB_OK);
    REQUIRE(pb_run_table(rb, 0, times, values, 3, PB_TABLE_LINEAR) == PB_OK);
    for (int32_t status = PB_OK; status == PB_OK;) {
      double y1[3] = {}, y2[3] = {}, t1 = 0, t2 = 0;
      status = pb_run_step(ra, y1, &t1);
      REQUIRE(pb_run_step(rb, y2, &t2) == status);
      REQUIRE(status >= 0);
      CHECK((t1 == t2 && y1[0] == y2[0] && y1[1] == y2[1] && y1[2] == y2[2]));
    }
  }
  // a hybrid one: its events, an event changing x and d, and a failed event leaving them as they were
  const int32_t a = system_of("counting-ball", R"({"h0": 2, "e": 0.5, "stop": 1})");
  const int32_t b = system_of("numeric-counting-ball", R"({"h0": 2, "e": 0.5, "stop": 1})");
  CHECK(pb_system_count(b, PB_EVENTS) == 1);
  double x[2] = {2, 0}, ea = 0, eb = 1;
  REQUIRE(pb_system_events(a, 0, x, nullptr, &ea) == PB_OK);
  REQUIRE(pb_system_events(b, 0, x, nullptr, &eb) == PB_OK);
  CHECK(ea == eb);
  double fa[2] = {0, -4}, fb[2] = {0, -4}, da = 0, db = 0;
  CHECK(pb_system_event(b, 0, -1, fb, nullptr) == PB_E_FAILED);
  CHECK((fb[0] == 0 && fb[1] == -4));
  REQUIRE(pb_system_discrete(b, &db) == PB_OK);
  CHECK(db == 0);
  REQUIRE(pb_system_event(a, 0, 0.6, fa, nullptr) == PB_OK);
  REQUIRE(pb_system_event(b, 0, 0.6, fb, nullptr) == PB_OK);
  CHECK((fa[0] == fb[0] && fa[1] == fb[1]));
  REQUIRE(pb_system_discrete(a, &da) == PB_OK);
  REQUIRE(pb_system_discrete(b, &db) == PB_OK);
  CHECK((da == 1 && db == 1));
  double dxa[2] = {}, dxb[2] = {1, 1};
  REQUIRE(pb_system_f(a, 0, fa, nullptr, dxa) == PB_OK);
  REQUIRE(pb_system_f(b, 0, fb, nullptr, dxb) == PB_OK);
  CHECK((dxa[0] == dxb[0] && dxa[1] == dxb[1]));
}

TEST_CASE("a system refused: an unknown type, an object that isn't a Model, bad props, an index out of range") {
  Open open;
  CHECK(system_of("no_such") == PB_E_NOT_FOUND);
  CHECK(system_of("slider") == PB_E_ARGUMENT);
  CHECK(text(pb_error()).find("isn't a Model") != std::string::npos);
  CHECK(system_of("tank", "{not json") == PB_E_ARGUMENT);
  CHECK(system_of("tank", "[1, 2]") == PB_E_ARGUMENT);
  const int32_t s = system_of("tank");
  CHECK(pb_system_name(s, PB_OUTPUTS, 3) == nullptr);
  CHECK(text(pb_error()).find("out of range") != std::string::npos);
  CHECK(pb_system_count(s, 7) == PB_E_ARGUMENT);
  CHECK(pb_system_f(s, 0, nullptr, nullptr, nullptr) == PB_E_ARGUMENT);
}

TEST_CASE("a flow run gives core::run's records and messages, a step at a time") {
  Open open;
  const json station = {{"objects", {{{"id", "spring-1"}, {"type", "spring"}, {"props", {{"k", 4}, {"x0", 1}}}}}}};
  const json graph = {
      {"nodes",
       {node("spring-1", "spring"), node("mux", "mux", {{"names", "x v"}, {"units", "m m/s"}}), node("scope", "scope"),
        node("disp", "display")}},
      {"edges",
       {wire("spring-1", "x", "mux", "x"), wire("spring-1", "v", "mux", "v"), wire("mux", "y", "scope", "a"),
        wire("spring-1", "x", "scope", "b"), wire("mux", "y", "disp", "in")}}};
  const json settings = {{"solver", "rk45"}};

  // the engine's own run, with the same settings and run id
  std::vector<json> want_records, want_messages;
  const core::Records sink = [&](std::span<const core::Sample> samples) {
    for (const auto& s : samples) want_records.push_back(core::signal_message(s));
  };
  core::SteppedRun reference(
      "run-x", graph, station, open.station, [&](const json& m) { want_messages.push_back(m); }, settings, nullptr,
      sink);
  while (reference.step()) {
  }

  const int32_t r = flow(graph, station, settings);
  REQUIRE(r > 0);
  std::vector<json> got_records, got_messages;
  int32_t status = PB_OK;
  double t = -1, last_t = -1;
  int steps = 0;
  while (status == PB_OK) {
    status = pb_run_step(r, nullptr, &t);
    CHECK(t > last_t);
    last_t = t;
    ++steps;
    const int32_t n = pb_run_records(r);
    const pb_record* rec = pb_run_record_data(r);
    const double* values = pb_run_values(r);
    const std::string text_buf = pb_run_text(r);
    for (int32_t i = 0; i < n; ++i) {
      const pb_record& one = rec[i];
      // rebuilt as the host would write it
      json m = {{"type", "signal"}, {"node", pb_run_name(r, one.node)}, {"t", one.t}};
      if (one.kind == PB_RECORD_NUMBER) m["v"] = values[one.first];
      else if (one.kind == PB_RECORD_VECTOR)
        m["v"] = std::vector<double>(values + one.first, values + one.first + one.count);
      else m["v"] = text_buf.substr(one.first, one.count);
      if (one.components != PB_NONE) m["components"] = json::parse(pb_run_name(r, one.components));
      if (const std::string port = pb_run_name(r, one.port); !port.empty()) m["port"] = port;
      got_records.push_back(m);
    }
    for (auto& m : lines(pb_run_messages(r))) got_messages.push_back(std::move(m));
  }
  CHECK(status == PB_DONE);
  CHECK(steps > 10);
  CHECK(last_t == Catch::Approx(1.0));
  CHECK(pb_run_step(r, nullptr, &t) == PB_E_STATE);
  // the run's id is its handle's: the messages compare without it
  for (auto* list : {&want_messages, &got_messages})
    for (auto& m : *list) m.erase("run");
  REQUIRE(got_records.size() == want_records.size());
  for (std::size_t i = 0; i < got_records.size(); ++i) {
    INFO("record " << i);
    CHECK(got_records[i] == want_records[i]);
  }
  REQUIRE(got_messages.size() == want_messages.size());
  for (std::size_t i = 0; i < got_messages.size(); ++i) {
    INFO("message " << i);
    CHECK(got_messages[i] == want_messages[i]);
  }
  CHECK(pb_run_free(r) == PB_OK);
}

TEST_CASE("a system run fed a table gives its outputs each step: g at the step's time, state and input") {
  Open open;
  const int32_t s = system_of("tank", R"({"d": 0.5})");
  const int32_t r = pb_run_system(s, R"({"solver": "rk4"})", 17);
  REQUIRE(r > 0);
  const double times[] = {0, 0.5, 1}, values[] = {0, 1, 0.25};
  REQUIRE(pb_run_table(r, 0, times, values, 3, PB_TABLE_LINEAR) == PB_OK);
  int32_t status = PB_OK;
  int steps = 0;
  while (status == PB_OK) {
    double y[3] = {}, t = 0;
    status = pb_run_step(r, y, &t);
    REQUIRE(status >= 0);
    ++steps;
    // u is the table at t, linear between its rows; y is g there, bit for bit
    const double u = t <= 0.5 ? t / 0.5 : 1 + (t - 0.5) * (0.25 - 1) / 0.5;
    CHECK(y[2] == Catch::Approx(u).margin(1e-12));
    double g[3] = {};
    REQUIRE(pb_system_g(s, t, &y[0], &y[2], g) == PB_OK);
    CHECK(y[1] == g[1]);
  }
  CHECK(status == PB_DONE);
  CHECK(steps == 101);
  CHECK(pb_run_table(r, 0, times, values, 3, PB_TABLE_HOLD) == PB_E_STATE);  // started
}

TEST_CASE("a system run fed a held table is the engine's own run of a flow with a Number, bit for bit") {
  Open open;
  const int32_t s = system_of("tank", R"({"d": 0.5, "x0": 0.2})");
  const int32_t r = pb_run_system(s, nullptr, 0);
  const double t0 = 0, v0 = 0.7;
  REQUIRE(pb_run_table(r, 0, &t0, &v0, 1, PB_TABLE_HOLD) == PB_OK);
  std::vector<double> xs;
  for (int32_t status = PB_OK; status == PB_OK;) {
    double y[3] = {}, t = 0;
    status = pb_run_step(r, y, &t);
    REQUIRE(status >= 0);
    xs.push_back(y[0]);
  }
  const json station = {{"objects", {{{"id", "tank-1"}, {"type", "tank"}, {"props", {{"d", 0.5}, {"x0", 0.2}}}}}}};
  const json graph = {
      {"nodes", {node("one", "constant", {{"value", 0.7}}), node("tank-1", "tank"), node("scope", "scope")}},
      {"edges", {wire("one", "y", "tank-1", "u"), wire("tank-1", "x", "scope", "a")}}};
  std::vector<double> want;
  const core::Records sink = [&](std::span<const core::Sample> samples) {
    for (const auto& sample : samples) want.push_back(std::get<double>(sample.v));
  };
  REQUIRE(core::run(
              "r", graph, station, open.station, [](const json&) {}, nullptr, {}, nullptr, nullptr, nullptr, nullptr,
              nullptr, sink) == "done");
  REQUIRE(xs.size() == want.size());
  for (std::size_t i = 0; i < xs.size(); ++i) {
    INFO("step " << i);
    CHECK(xs[i] == want[i]);
  }
}

TEST_CASE("a system run's input from the host's callback, at the run's times") {
  Open open;
  static double slope = 2.0;
  pb_set_host_input(
      [](void* user, int32_t, int32_t input, double t) { return *static_cast<double*>(user) * t + input; }, &slope);
  const int32_t s = system_of("tank", R"({"d": 1})");  // feedthrough: its outputs show u
  const int32_t r = pb_run_system(s, nullptr, 0);
  REQUIRE(pb_run_callback(r, 0) == PB_OK);
  double y[3] = {}, t = 0;
  for (int i = 0; i < 5; ++i) REQUIRE(pb_run_step(r, y, &t) == PB_OK);
  CHECK(y[2] == 2.0 * t);
  REQUIRE(pb_system_free(s) == PB_OK);  // a run keeps what it needs of its system
  REQUIRE(pb_run_step(r, y, &t) == PB_OK);
  CHECK(y[2] == 2.0 * t);
  pb_set_host_input(nullptr, nullptr);
}

TEST_CASE("a run refused: inputs to a flow, a table that doesn't increase, a Step flow, a bad graph") {
  Open open;
  const int32_t s = system_of("tank");
  const int32_t r = pb_run_system(s, nullptr, 0);
  const double times[] = {0, 0}, values[] = {1, 2};
  CHECK(pb_run_table(r, 0, times, values, 2, PB_TABLE_LINEAR) == PB_E_ARGUMENT);
  CHECK(pb_run_table(r, 1, times, values, 1, PB_TABLE_LINEAR) == PB_E_ARGUMENT);
  CHECK(pb_run_table(r, 0, times, values, 1, 9) == PB_E_ARGUMENT);
  CHECK(pb_run_callback(99, 0) == PB_E_NOT_FOUND);

  const json sine = {{"nodes", {node("sine", "sine"), node("scope", "scope")}},
                     {"edges", {wire("sine", "y", "scope", "a")}}};
  const int32_t f = flow(sine, nullptr);
  CHECK(pb_run_callback(f, 0) == PB_E_ARGUMENT);

  const json steps = {{"nodes", {node("start", "start"), node("say", "say")}},
                      {"edges", {wire("start", "next", "say", "in")}}};
  CHECK(flow(steps, nullptr) == PB_E_UNSUPPORTED);
  CHECK(text(pb_error()).find("Step flow") != std::string::npos);

  const int32_t bad = flow({{"nodes", {node("what", "no_such_block")}}, {"edges", json::array()}}, nullptr);
  REQUIRE(bad > 0);
  double t = 0;
  CHECK(pb_run_step(bad, nullptr, &t) == PB_E_FAILED);
  CHECK(text(pb_error()).find("no_such_block") != std::string::npos);
  CHECK(lines(pb_run_messages(bad)).back()["type"] == "run.finished");
  CHECK(pb_run_step(bad, nullptr, &t) == PB_E_STATE);

  const std::string not_json = "{";
  CHECK(pb_run_flow(not_json.data(), not_json.size(), nullptr, 0, nullptr, 0, nullptr, 0) == PB_E_ARGUMENT);
}

// ---- The Station page (ABI 2, paperboat#301): a host's calls give what the station's own page gives ----

namespace {

// A page's host: what a run emits and records (rebuilt as signal messages, as Paperboat's station host writes them),
// and what it does when the run polls.
struct PageHost {
  std::vector<json> messages, records;
  int polls = 0;
  std::function<int32_t(int32_t run)> on_poll;

  static void emit(void* user, int32_t, const char* text, size_t size) {
    static_cast<PageHost*>(user)->messages.push_back(json::parse(std::string_view(text, size)));
  }
  static void take(void* user, int32_t run, int32_t count) {
    auto& h = *static_cast<PageHost*>(user);
    const pb_record* rec = pb_run_record_data(run);
    const double* values = pb_run_values(run);
    const std::string text_buf = pb_run_text(run);
    for (int32_t i = 0; i < count; ++i) {
      const pb_record& one = rec[i];
      json m = {{"type", "signal"}, {"node", pb_run_name(run, one.node)}};
      if (one.kind & PB_RECORD_INDEX) m["t"] = static_cast<std::size_t>(one.t);
      else m["t"] = one.t;
      const uint32_t kind = one.kind & ~PB_RECORD_INDEX;
      if (kind == PB_RECORD_NUMBER) m["v"] = values[one.first];
      else if (kind == PB_RECORD_VECTOR)
        m["v"] = std::vector<double>(values + one.first, values + one.first + one.count);
      else m["v"] = text_buf.substr(one.first, one.count);
      if (one.components != PB_NONE) m["components"] = json::parse(pb_run_name(run, one.components));
      if (const std::string port = pb_run_name(run, one.port); !port.empty()) m["port"] = port;
      h.records.push_back(std::move(m));
    }
  }
  static int32_t poll(void* user, int32_t run) {
    auto& h = *static_cast<PageHost*>(user);
    ++h.polls;
    return h.on_poll ? h.on_poll(run) : 0;
  }
  void install() { pb_set_page_host(&emit, &take, &poll, this); }
};

json page_json(const char* out) {
  REQUIRE(out != nullptr);
  return json::parse(out);
}

int32_t page_run(int32_t page, const std::string& id, const json& graph, const json& station, const json& settings,
                 bool paced = false) {
  const std::string g = graph.dump(), s = station.dump(), set = settings.is_null() ? "" : settings.dump();
  return pb_page_run(page, id.data(), id.size(), g.data(), g.size(), s.data(), s.size(), nullptr, 0, set.data(),
                     set.size(), paced ? 1 : 0);
}

const json kSpring = {{"objects", {{{"id", "spring-1"}, {"type", "spring"}, {"props", {{"k", 4}, {"x0", 1}}}}}}};

}  // namespace

TEST_CASE(
    "a page over the open station: its info, handshake, shows, values, analyses and flow files are its own page's (ABI 2)") {
  Open open;
  const auto native = core::native_page(open.station);
  const int32_t page = pb_page_new(nullptr, 0, nullptr, 0);
  REQUIRE(page > 0);

  const json info = page_json(pb_page_info(page));
  CHECK(info["engine"] == "rig");
  CHECK(info["domain"] == "rig");
  CHECK(info["run"]["mode"] == "clock");
  CHECK(info["run"]["dt"] == 0.01);
  CHECK(info["run"]["duration"] == 1);

  const json hello = page_json(pb_page_hello(page));
  const core::PageHello want = native->hello();
  CHECK(hello["station_view"] == want.station_view);
  CHECK(hello["flows"] == want.flows);
  CHECK(hello["catalog"] == want.catalog);
  CHECK(hello["graph"] == want.graph);

  const auto show = [&](const json& station, const json& variables, bool report) {
    const std::string s = station.dump(), v = variables.dump();
    return page_json(pb_page_show(page, s.data(), s.size(), v.data(), v.size(), report ? 1 : 0));
  };
  const json vars = json::array({{{"name", "gain"}, {"type", "number"}, {"value", 2}}});
  const json shown = show(kSpring, vars, true);
  const std::vector<json> want_shown = native->show(kSpring, vars, true);
  CHECK(shown["messages"] == json(want_shown));
  CHECK(shown["messages"][0]["type"] == "variables.values");
  CHECK(shown["messages"][1]["type"] == "scene");
  // a station or variables that don't resolve: the error the session shows, with its kind and place
  const json no_type = show({{"objects", {{{"id", "x"}, {"type", "no_such_object"}}}}}, json::array(), false);
  CHECK(no_type["kind"] == "station");
  CHECK(no_type["error"].get<std::string>().find("no_such_object") != std::string::npos);
  const json bad_vars = json::array({{{"name", "gain"}, {"type", "number"}, {"value", "two"}}});
  const json refused = show(kSpring, bad_vars, true);
  CHECK(refused["kind"] == "variables");
  CHECK_FALSE(refused["error"].get<std::string>().empty());

  const std::string v = vars.dump();
  CHECK(page_json(pb_page_values(page, v.data(), v.size()))["values"] == native->values(vars));

  const json request = {
      {"type", "analysis.request"}, {"id", "a1"}, {"analysis", "no/such"}, {"graph", {{"nodes", json::array()}}}};
  const std::string req = request.dump(), st = kSpring.dump();
  CHECK(page_json(pb_page_analyse(page, req.data(), req.size(), st.data(), st.size(), v.data(), v.size())) ==
        native->analyse(request, kSpring, vars));

  const json psf = {{"paperboat", 1},
                    {"flow", {{"nodes", {node("sine", "sine")}}, {"edges", json::array()}}},
                    {"overrides", {{"variables", {{"nope", 3}}}}},
                    {"run", {{"duration", 2}}}};
  const std::string f = psf.dump();
  const json start = page_json(pb_page_flow_start(page, f.data(), f.size()));
  const core::FlowStart want_start = native->flow_start(psf);
  CHECK(start["graph"] == want_start.graph);
  CHECK(start["station"] == want_start.station);
  CHECK(start["variables"] == want_start.variables);
  CHECK(start["run"] == want_start.run);
  CHECK(start["misfits"] == json(want_start.misfits));
  CHECK(start["graph"]["nodes"][0]["id"] == "sine");
  CHECK_FALSE(start["misfits"].empty());  // the variable "nope" the station hasn't
  CHECK(start["run"] == json({{"duration", 2}}));
  const std::string newer = R"({"paperboat": 99})";
  CHECK(page_json(pb_page_flow_start(page, newer.data(), newer.size())).contains("error"));

  // a page started with a flow file (--psf)
  const int32_t with_psf = pb_page_new(f.data(), f.size(), nullptr, 0);
  REQUIRE(with_psf > 0);
  // station.toml's [run] over the station's own (PAPERBOAT_RUN): the page's run settings
  const std::string run = R"({"dt": 0.05, "duration": 3})";
  const int32_t with_run = pb_page_new(nullptr, 0, run.data(), run.size());
  REQUIRE(with_run > 0);
  const json run_info = page_json(pb_page_info(with_run));
  CHECK(run_info["run"]["dt"] == 0.05);
  CHECK(run_info["run"]["duration"] == 3);
  CHECK(pb_page_free(with_run) == PB_OK);
  const std::string bad_run = R"({"dt": "fast"})";
  CHECK(pb_page_new(nullptr, 0, bad_run.data(), bad_run.size()) == PB_E_ARGUMENT);
  CHECK(pb_page_free(with_psf) == PB_OK);
  CHECK(pb_page_free(page) == PB_OK);
  CHECK(pb_page_free(page) == PB_E_NOT_FOUND);
  CHECK(pb_page_hello(page) == nullptr);
  CHECK(text(pb_error()).find("no page") != std::string::npos);
}

TEST_CASE(
    "a page's run gives what the station's own page's run gives: its messages and records, through the host (ABI 2)") {
  Open open;
  const json graph = {
      {"nodes",
       {node("spring-1", "spring"), node("mux", "mux", {{"names", "x v"}, {"units", "m m/s"}}), node("scope", "scope"),
        node("disp", "display")}},
      {"edges",
       {wire("spring-1", "x", "mux", "x"), wire("spring-1", "v", "mux", "v"), wire("mux", "y", "scope", "a"),
        wire("spring-1", "x", "scope", "b"), wire("mux", "y", "disp", "in")}}};
  const json settings = {{"solver", "rk45"}};

  std::vector<json> want_messages, want_records;
  {
    const auto native = core::native_page(open.station);
    const core::Records sink = [&](std::span<const core::Sample> samples) {
      for (const auto& s : samples) want_records.push_back(core::signal_message(s));
    };
    std::stop_source stop;
    CHECK(native->run(
              "run-x", graph, kSpring, nullptr, settings, [&](const json& m) { want_messages.push_back(m); }, sink,
              core::LiveRun{.paced = false}, stop.get_token()) == "done");
  }

  PageHost host;
  host.install();
  const int32_t page = pb_page_new(nullptr, 0, nullptr, 0);
  REQUIRE(page > 0);
  CHECK(page_run(page, "run-x", graph, kSpring, settings) == PB_OK);
  CHECK(host.polls > 10);  // between steps, as a live run asks for its keys
  REQUIRE(host.records.size() == want_records.size());
  CHECK(host.records.size() > 10);
  for (std::size_t i = 0; i < host.records.size(); ++i) {
    INFO("record " << i);
    CHECK(host.records[i] == want_records[i]);
  }
  REQUIRE(host.messages.size() == want_messages.size());
  for (std::size_t i = 0; i < host.messages.size(); ++i) {
    INFO("message " << i);
    CHECK(host.messages[i] == want_messages[i]);
  }
  CHECK(host.messages.back()["type"] == "run.finished");

  // a run that fails: PB_E_FAILED and its error
  host = {};
  host.install();
  CHECK(page_run(page, "run-y", {{"nodes", {node("what", "no_such_block")}}, {"edges", json::array()}}, kSpring,
                 nullptr) == PB_E_FAILED);
  CHECK(text(pb_error()).find("no_such_block") != std::string::npos);
  CHECK(host.messages.back()["type"] == "run.finished");
}

TEST_CASE(
    "a live page run reads keys, variables and speed the host gives as it polls, and stops when the host says (ABI 2)") {
  Open open;
  PageHost host;
  int32_t live_run = 0;
  host.on_poll = [&](int32_t run) -> int32_t {
    live_run = run;
    if (host.polls == 1) {
      const std::string down = R"(["Space"])";
      CHECK(pb_page_keys(run, down.data(), down.size()) == PB_OK);
      CHECK(pb_page_speed(run, 2) == PB_OK);
      CHECK(pb_page_speed(run, -1) == PB_E_ARGUMENT);
      const std::string not_keys = R"({"Space": true})";
      CHECK(pb_page_keys(run, not_keys.data(), not_keys.size()) == PB_E_ARGUMENT);
      const std::string vars = "[]";
      CHECK(pb_page_tune(run, vars.data(), vars.size()) == PB_OK);
    }
    return host.polls >= 40 ? 1 : 0;
  };
  host.install();
  const int32_t page = pb_page_new(nullptr, 0, nullptr, 0);
  REQUIRE(page > 0);
  const json graph = {{"nodes", {node("k", "key"), node("scope", "scope")}},
                      {"edges", {wire("k", "pressed", "scope", "a")}}};
  CHECK(page_run(page, "run-k", graph, kSpring, {{"duration", 10}}) == PB_CANCELLED);
  CHECK(host.polls >= 40);
  bool pressed = false;
  for (const auto& r : host.records)
    if (r["node"] == "scope" && r["v"] == 1.0) pressed = true;
  CHECK(pressed);
  REQUIRE_FALSE(host.messages.empty());
  CHECK(host.messages.back()["type"] == "run.finished");
  CHECK(host.messages.back()["status"] == "cancelled");
  // the run's handle is gone with it
  const std::string down = "[]";
  CHECK(pb_page_keys(live_run, down.data(), down.size()) == PB_E_NOT_FOUND);
}
