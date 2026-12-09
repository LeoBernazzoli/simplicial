#pragma once

// Test fixture: a tiny domain of the tests' own, "rig", so the engine's tests need nothing
// from the examples. One station object, a slider: a mass on a rail, pushed by a force
// (clamped to max_force). Its linked block takes force and gives x and v.
// data/rig.toml is its descriptor: a PD loop that brings the slider back to x = 0.

#include <algorithm>
#include <deque>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "paperboat/toolkit/descriptor.hpp"
#include "paperboat/toolkit/model.hpp"
#include "paperboat/toolkit/registry.hpp"
#include "paperboat/toolkit/solve.hpp"
#include "paperboat/toolkit/station.hpp"

namespace rig {

namespace tk = paperboat::toolkit;

struct Slider final : tk::StationObject {
  explicit Slider(const tk::Values& p)
      : mass(tk::get_or(p, "mass")), max_force(tk::get_or(p, "max_force")), x(tk::get_or(p, "x0")) {}
  tk::Values read() const override { return {{"x", x}, {"v", v}}; }
  void step(const tk::Context& ctx, const tk::Values& in) override {  // semi-implicit Euler
    v += std::clamp(tk::get_or(in, "force"), -max_force, max_force) / mass * ctx.dt;
    x += v * ctx.dt;
  }
  std::vector<tk::Entity> entities(const std::string& id, double z) const override {
    return {{.id = id + "/rail", .shape = "box", .pos = {0, -0.1, z}, .size = {8, 0.05, 0.3}},
            {.id = id + "/body", .shape = "box", .pos = {x, 0, z}, .size = {0.5, 0.3, 0.4}}};
  }
  double mass, max_force, x, v = 0;
};

// A top that turns for its first half second, then stands upright again (rot back to zero): what a scene
// patch sends for a field an entity stops sending (#126).
struct Spinner final : tk::StationObject {
  explicit Spinner(const tk::Values&) {}
  tk::Values read() const override { return {}; }
  void step(const tk::Context& ctx, const tk::Values&) override { t = ctx.t + ctx.dt; }
  std::vector<tk::Entity> entities(const std::string& id, double z) const override {
    return {{.id = id + "/top", .shape = "box", .pos = {0, 0, z}, .rot = {0, t < 0.5 ? t : 0.0, 0}}};
  }
  double t = 0;
};

// A mass on a spring as a Model (model.hpp): the run's solver advances it. x'' = force - k·x from
// x0 at rest: unforced, x = x0·cos(√k t).
struct Spring final : tk::Model {
  explicit Spring(const tk::Values& p)
      : Model({tk::get_or(p, "x0", 1), 0.0}, tk::get_text(p, "solver", "auto")), k(tk::get_or(p, "k", 1)) {}
  tk::solve::State derivatives(double, const tk::solve::State& s, const tk::Values& in) const override {
    return {s[1], tk::get_or(in, "force") - k * s[0]};
  }
  tk::Values read() const override { return {{"x", x()[0]}, {"v", x()[1]}}; }
  std::vector<tk::Entity> entities(const std::string& id, double z) const override {
    return {{.id = id + "/body", .shape = "box", .pos = {x()[0], 0, z}, .size = {0.3, 0.3, 0.3}}};
  }
  double k;
};

// A stopwatch as a Model: x = t, and `seen`, the time of its last derivatives() call, which it reads out (as a
// Python station's Model keeps what it works out there: 01-smart-thermostat-python's ambient temperature).
struct Stopwatch final : tk::Model {
  explicit Stopwatch(const tk::Values&) : Model({0.0}) {}
  tk::solve::State derivatives(double t, const tk::solve::State&, const tk::Values&) const override {
    seen = t;
    return {1.0};
  }
  tk::Values read() const override { return {{"x", x()[0]}, {"seen", seen}}; }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  mutable double seen = 0;
};

// A ball dropped from h0 onto the floor (#114): x = [height, velocity], x'' = −g. Its event is the floor
// (height = 0); falling onto it, it bounces back at `e` times its speed.
struct Ball final : tk::Model {
  explicit Ball(const tk::Values& p) : Model({tk::get_or(p, "h0", 1), 0.0}), e(tk::get_or(p, "e", 0.8)) {}
  tk::solve::State derivatives(double, const tk::solve::State& s, const tk::Values&) const override {
    return {s[1], -9.81};
  }
  tk::solve::State events(double, const tk::solve::State& s, const tk::Values&) const override { return {s[0]}; }
  void on_event(std::size_t, double, tk::solve::State& s, const tk::Values&) override {
    if (s[1] < 0) s = {0.0, -e * s[1]};
  }
  tk::Values read() const override { return {{"h", x()[0]}, {"v", x()[1]}}; }
  std::vector<tk::Entity> entities(const std::string& id, double z) const override {
    return {{.id = id + "/ball", .shape = "sphere", .pos = {0, x()[0], z}, .size = {0.1, 0.1, 0.1}}};
  }
  double e;
};

// The ball, counting its bounces in its discrete state (articula#183): d = [bounces], outside x, changed only by
// on_event. Its gravity stops after `stop` bounces (so derivatives() reads d), and it gives the count as an output.
struct CountingBall final : tk::Model {
  explicit CountingBall(const tk::Values& p)
      : Model({tk::get_or(p, "h0", 1), 0.0}), e(tk::get_or(p, "e", 0.8)), stop(tk::get_or(p, "stop", 1e9)) {
    discrete() = {0.0};
  }
  tk::solve::State derivatives(double, const tk::solve::State& s, const tk::Values&) const override {
    return {s[1], d()[0] >= stop ? 0.0 : -9.81};
  }
  tk::solve::State events(double, const tk::solve::State& s, const tk::Values&) const override { return {s[0]}; }
  void on_event(std::size_t, double, tk::solve::State& s, const tk::Values&) override {
    if (s[1] >= 0) return;
    s = {0.0, -e * s[1]};
    discrete()[0] += 1;
  }
  std::vector<tk::StateDef> discrete_states() const override { return {{.id = "bounces"}}; }
  tk::Values read() const override { return {{"h", x()[0]}, {"v", x()[1]}, {"bounces", d()[0]}}; }
  std::vector<tk::Entity> entities(const std::string&, double) const override { return {}; }
  double e, stop;
};

// A PID in continuous form (#108): u = kp·e + ki·∫e + kd·n·(e − z), z' = n·(e − z) (the derivative
// through a first-order filter of bandwidth n). Its states are the run's to integrate: step() gives
// u at them and never integrates.
struct ContinuousPid final : tk::Block {
  ContinuousPid(const tk::Values& p, const tk::Config&)
      : kp(tk::get_or(p, "kp", 1)), ki(tk::get_or(p, "ki")), kd(tk::get_or(p, "kd")), n(tk::get_or(p, "n", 100)) {}
  tk::Values step(const tk::Context&, const tk::Values& in) override {
    const double e = tk::get_or(in, "e");
    return {{"u", kp * e + ki * x[0] + kd * n * (e - x[1])}};
  }
  std::size_t states() const override { return 2; }
  std::vector<double> state() const override { return x; }
  void set_state(const std::vector<double>& s) override { x = s; }
  std::vector<double> derivatives(const tk::Context&, const tk::Values& in) const override {
    const double e = tk::get_or(in, "e");
    return {e, n * (e - x[1])};
  }
  double kp, ki, kd, n;
  std::vector<double> x = {0, 0};
};

// The control blocks the engine used to ship built-in: the rig's own copies, so the engine's
// tests still exercise a clock loop, a delay and a tunable PID without the optional toolkit.
struct TestPid final : tk::Block {
  TestPid(const tk::Values& p, const tk::Config&)
      : kp(tk::get_or(p, "kp", 1)), ki(tk::get_or(p, "ki")), kd(tk::get_or(p, "kd")) {}
  tk::Values step(const tk::Context& ctx, const tk::Values& in) override {
    const double e = tk::get_or(in, "e");
    integral += e * ctx.dt;
    const double derivative = (prev && ctx.dt > 0) ? (e - *prev) / ctx.dt : 0.0;
    prev = e;
    return {{"u", kp * e + ki * integral + kd * derivative}};
  }
  // What step() would give, from a copy: an algebraic loop through it is solved at the hits.
  std::optional<tk::Values> outputs_for(const tk::Context& ctx, const tk::Values& in) const override {
    return TestPid(*this).step(ctx, in);
  }
  bool set_param(std::string_view id, double value) override {
    double* gain = id == "kp" ? &kp : id == "ki" ? &ki : id == "kd" ? &kd : nullptr;
    if (gain) *gain = value;
    return gain != nullptr;
  }
  double kp, ki, kd;
  double integral = 0.0;
  std::optional<double> prev;
};

struct TestIntegrator final : tk::Block {
  TestIntegrator(const tk::Values& p, const tk::Config& c)
      : y(tk::get_or(p, "initial")), solver(tk::solve::make(c.contains("solver") ? c.at("solver") : "auto")) {}
  tk::Values outputs() const override { return {{"y", y}}; }
  tk::Values step(const tk::Context& ctx, const tk::Values& in) override {
    tk::solve::State s = {y};
    solver->step(s, ctx.t, ctx.dt,
                 [&](double, const tk::solve::State&) { return tk::solve::State{tk::get_or(in, "u")}; });
    y = s[0];
    return outputs();
  }
  double y;
  std::unique_ptr<tk::solve::Solver> solver;
};

struct TestLag final : tk::Block {
  TestLag(const tk::Values& p, const tk::Config& c)
      : tau(tk::get_or(p, "tau", 1)), solver(tk::solve::make(c.contains("solver") ? c.at("solver") : "auto")) {}
  tk::Values outputs() const override { return {{"y", y}}; }
  tk::Values step(const tk::Context& ctx, const tk::Values& in) override {
    const double u = tk::get_or(in, "u");
    if (tau <= 0) {
      y = u;
    } else {
      tk::solve::State s = {y};
      solver->step(s, ctx.t, ctx.dt,
                   [&](double, const tk::solve::State& x) { return tk::solve::State{(u - x[0]) / tau}; });
      y = s[0];
    }
    return outputs();
  }
  double tau;
  double y = 0.0;
  std::unique_ptr<tk::solve::Solver> solver;
};

struct TestDelay final : tk::Block {
  TestDelay(const tk::Values& p, const tk::Config&)
      : n(std::max<std::size_t>(1, static_cast<std::size_t>(std::lround(tk::get_or(p, "steps", 1))))),
        initial(tk::get_or(p, "initial")) {}
  tk::Values outputs() const override {
    if (past.size() < n) return {{"y", initial}};
    return {{"y", past.front()}};
  }
  tk::Values step(const tk::Context&, const tk::Values& in) override {
    const auto it = in.find("u");
    past.push_back(it == in.end() ? tk::Value{0.0} : it->second);
    if (past.size() > n) past.pop_front();
    return {};
  }
  std::size_t n;
  double initial;
  std::deque<tk::Value> past;
};

struct Pd final : tk::Block {
  explicit Pd(const tk::Values& p) : kp(tk::get_or(p, "kp", 4)), kd(tk::get_or(p, "kd", 3)) {}
  tk::Values step(const tk::Context& ctx, const tk::Values& in) override {
    const double e = tk::get_or(in, "e");
    const double derivative = (prev && ctx.dt > 0) ? (e - *prev) / ctx.dt : 0.0;
    prev = e;
    return {{"u", kp * e + kd * derivative}};
  }
  double kp, kd;
  std::optional<double> prev;
};

inline const tk::Registry& registry() {
  static const tk::Registry r = [] {
    tk::Registry out = tk::builtins();
    out.add(
        tk::define_block<Pd>("rig", {.type = "pd",
                                     .label = "PD",
                                     .inputs = {{"e"}},
                                     .outputs = {{"u"}},
                                     .params = {{.id = "kp", .default_value = 4}, {.id = "kd", .default_value = 3}}}));
    // The PD with a sample time of its own (#126): it runs at offset + k·sample_time only.
    out.add(tk::define_block<Pd>("rig", {.type = "dpd",
                                         .label = "Discrete PD",
                                         .inputs = {{"e"}},
                                         .outputs = {{"u"}},
                                         .params = {{.id = "kp", .default_value = 4},
                                                    {.id = "kd", .default_value = 3},
                                                    {.id = "sample_time", .default_value = 0.1},
                                                    {.id = "sample_offset", .default_value = 0}}}));
    auto pid = tk::define_block<TestPid>("control", {.type = "test_pid",
                                                     .label = "PID",
                                                     .inputs = {{"e"}},
                                                     .outputs = {{"u"}},
                                                     .params = {{.id = "kp", .default_value = 1},
                                                                {.id = "ki", .default_value = 0},
                                                                {.id = "kd", .default_value = 0}}});
    pid.def.elementwise = true;
    out.add(std::move(pid));
    out.add(tk::define_block<ContinuousPid>("control", {.type = "cpid",
                                                        .label = "Continuous PID",
                                                        .inputs = {{"e"}},
                                                        .outputs = {{"u"}},
                                                        .params = {{.id = "kp", .default_value = 1},
                                                                   {.id = "ki", .default_value = 0},
                                                                   {.id = "kd", .default_value = 0},
                                                                   {.id = "n", .default_value = 100}}}));
    auto integ = tk::define_block<TestIntegrator>(
        "control",
        {.type = "test_integrator",
         .label = "Integrator",
         .inputs = {{"u"}},
         .outputs = {{"y"}},
         .params = {{.id = "initial", .default_value = 0}, {.id = "solver", .type = "text", .default_text = "auto"}}});
    integ.def.feedthrough = false;
    integ.def.elementwise = true;
    out.add(std::move(integ));
    auto lag = tk::define_block<TestLag>(
        "control",
        {.type = "lag",
         .label = "Lag",
         .inputs = {{"u"}},
         .outputs = {{"y"}},
         .params = {{.id = "tau", .default_value = 1}, {.id = "solver", .type = "text", .default_text = "auto"}}});
    lag.def.feedthrough = false;
    lag.def.elementwise = true;
    out.add(std::move(lag));
    auto delay = tk::define_block<TestDelay>(
        "control", {.type = "delay",
                    .label = "Delay",
                    .inputs = {{"u", "any"}},
                    .outputs = {{"y", "any"}},
                    .params = {{.id = "steps", .default_value = 1}, {.id = "initial", .default_value = 0}}});
    delay.def.feedthrough = false;
    out.add(std::move(delay));
    out.add(tk::define_object<Slider>("rig", {.type = "slider",
                                              .label = "Slider",
                                              .role = "body",
                                              .props = {{.id = "mass", .default_value = 1},
                                                        {.id = "max_force", .default_value = 50},
                                                        {.id = "x0", .default_value = 0}},
                                              .links = {},
                                              .block = tk::BlockDef{.type = "slider",
                                                                    .label = "Slider",
                                                                    .kind = tk::Kind::Source,
                                                                    .inputs = {{"force"}},
                                                                    .outputs = {{"x"}, {"v"}}}}));
    out.add(tk::define_object<Ball>(
        "rig",
        {.type = "ball",
         .label = "Ball",
         .role = "body",
         .props = {{.id = "h0", .default_value = 1}, {.id = "e", .default_value = 0.8}},
         .links = {},
         .block = tk::BlockDef{.type = "ball", .label = "Ball", .kind = tk::Kind::Source, .outputs = {{"h"}, {"v"}}}}));
    out.add(tk::define_object<CountingBall>("rig", {.type = "counting-ball",
                                                    .label = "Counting ball",
                                                    .role = "body",
                                                    .props = {{.id = "h0", .default_value = 1},
                                                              {.id = "e", .default_value = 0.8},
                                                              {.id = "stop", .default_value = 1e9}},
                                                    .links = {},
                                                    .block = tk::BlockDef{.type = "counting-ball",
                                                                          .label = "Counting ball",
                                                                          .kind = tk::Kind::Source,
                                                                          .outputs = {{"h"}, {"v"}, {"bounces"}}}}));
    out.add(
        tk::define_object<Spring>("rig", {.type = "spring",
                                          .label = "Spring",
                                          .role = "body",
                                          .props = {{.id = "k", .default_value = 1}, {.id = "x0", .default_value = 1}},
                                          .links = {},
                                          .block = tk::BlockDef{.type = "spring",
                                                                .label = "Spring",
                                                                .kind = tk::Kind::Source,
                                                                .inputs = {{"force"}},
                                                                .outputs = {{"x"}, {"v"}}}}));
    out.add(tk::define_object<Stopwatch>(
        "rig",
        {.type = "stopwatch",
         .label = "Stopwatch",
         .role = "body",
         .props = {},
         .links = {},
         .block = tk::BlockDef{
             .type = "stopwatch", .label = "Stopwatch", .kind = tk::Kind::Source, .outputs = {{"x"}, {"seen"}}}}));
    out.add(tk::define_object<Spinner>(
        "rig", {.type = "spinner", .label = "Spinner", .role = "body", .props = {}, .links = {}}));
    return out;
  }();
  return r;
}

inline const tk::Catalog& catalog() {
  static const tk::Catalog c = tk::load_descriptor_file(PAPERBOAT_TEST_DATA "/rig.toml", registry());
  return c;
}

}  // namespace rig
