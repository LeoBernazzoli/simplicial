// The parity fixtures' own station (#257), written for the bench (README.md): two Models of numbers.
//
// - linear-plant: two masses on springs and dampers, x' = A x + B u, y = C x, with linear() giving A, B, C and D
//   exactly (a linear station, which Julix linearizes exactly).
// - maths-model: a driven, damped pendulum whose equations call the C library's maths (sin, cos, exp, log1p, expm1,
//   pow, sqrt, cbrt, hypot, atan2, tanh, asinh, erf, lgamma): each is wasi-libc's in the module, the same bits on
//   every platform, where a native build takes the platform's own.

#include "domain/parity.hpp"

#include <cmath>
#include <span>

namespace parity {
namespace {

using paperboat::Values;
using paperboat::get_or;

class LinearPlant final : public paperboat::NumericModel {
 public:
  explicit LinearPlant(const Values& props)
      : NumericModel({0.0, 0.0, 0.0, 0.0}),
        m1_(get_or(props, "m1")),
        m2_(get_or(props, "m2")),
        k1_(get_or(props, "k1")),
        k2_(get_or(props, "k2")),
        c1_(get_or(props, "c1")),
        c2_(get_or(props, "c2")) {}

  // x: the masses' positions s1, s2 and velocities v1, v2; u: a force on the first mass.
  void derivatives_into(double, std::span<const double> x, std::span<const double> u, std::span<double> dx) const override {
    const auto a = matrices();
    for (std::size_t i = 0; i < 4; ++i) {
      double sum = a.B[i] * u[0];
      for (std::size_t j = 0; j < 4; ++j) sum += a.A[i * 4 + j] * x[j];
      dx[i] = sum;
    }
  }

  // y: the second mass's position and velocity.
  void outputs_into(double, std::span<const double> x, std::span<const double>, std::span<double> y) const override {
    y[0] = x[1];
    y[1] = x[3];
  }

  std::vector<paperboat::toolkit::StateDef> states() const override {
    return {{"s1", "m"}, {"s2", "m"}, {"v1", "m/s"}, {"v2", "m/s"}};
  }

  std::optional<paperboat::toolkit::LinearModel> linear() const override { return matrices(); }

  std::vector<paperboat::Entity> entities(const std::string&, double) const override { return {}; }

 private:
  paperboat::toolkit::LinearModel matrices() const {
    // m1 s1'' = u - k1 s1 - c1 v1 - k2 (s1 - s2) - c2 (v1 - v2);  m2 s2'' = k2 (s1 - s2) + c2 (v1 - v2)
    return {.inputs = {"u"},
            .outputs = {"y", "v"},
            .states = 4,
            .A = {0.0, 0.0, 1.0, 0.0,  //
                  0.0, 0.0, 0.0, 1.0,  //
                  -(k1_ + k2_) / m1_, k2_ / m1_, -(c1_ + c2_) / m1_, c2_ / m1_,  //
                  k2_ / m2_, -k2_ / m2_, c2_ / m2_, -c2_ / m2_},
            .B = {0.0, 0.0, 1.0 / m1_, 0.0},
            .C = {0.0, 1.0, 0.0, 0.0,  //
                  0.0, 0.0, 0.0, 1.0},
            .D = {0.0, 0.0},
            .discrete = false,
            .sample_time = 0.0};
  }

  double m1_, m2_, k1_, k2_, c1_, c2_;
};

class MathsModel final : public paperboat::NumericModel {
 public:
  explicit MathsModel(const Values& props)
      : NumericModel({get_or(props, "angle_start"), 0.0, 0.0}), damping_(get_or(props, "damping")) {}

  // x: the angle, its rate and a filtered state; u: a drive.
  void derivatives_into(double t, std::span<const double> x, std::span<const double> u, std::span<double> dx) const override {
    const double drive = u[0] * std::cos(2.0 * t) * std::exp(-0.1 * t);
    dx[0] = x[1];
    dx[1] = -std::sin(x[0]) - damping_ * std::tanh(x[1]) + drive + 0.05 * std::atan2(x[2], 1.0 + x[0] * x[0]);
    dx[2] = -x[2] + std::log1p(x[1] * x[1]) * std::exp(-x[0] * x[0]) + 0.1 * std::cbrt(x[0]) -
            0.05 * std::expm1(-x[2] * x[2]) + 0.02 * std::asinh(x[1]) - 0.01 * std::hypot(x[0], x[1]);
  }

  // y: the angle and a mix of the state through more of the library.
  void outputs_into(double, std::span<const double> x, std::span<const double>, std::span<double> y) const override {
    y[0] = x[0];
    y[1] = std::pow(1.0 + x[2] * x[2], 0.3) * std::sqrt(1.0 + x[1] * x[1]) + std::erf(x[0]) + std::lgamma(2.0 + x[2] * x[2]);
  }

  std::vector<paperboat::toolkit::StateDef> states() const override { return {{"angle", "rad"}, {"rate", "rad/s"}, {"filtered", ""}}; }

  std::vector<paperboat::Entity> entities(const std::string&, double) const override { return {}; }

 private:
  double damping_;
};

}  // namespace

void register_parity(paperboat::Registry& registry) {
  registry.add(paperboat::define_object<LinearPlant>(
      "parity",
      {.type = "linear-plant",
       .label = "Linear plant",
       .role = "body",
       .props = {{.id = "m1", .default_value = 1.0, .unit = "kg"},
                 {.id = "m2", .default_value = 0.5, .unit = "kg"},
                 {.id = "k1", .default_value = 40.0, .unit = "N/m"},
                 {.id = "k2", .default_value = 25.0, .unit = "N/m"},
                 {.id = "c1", .default_value = 0.8, .unit = "N.s/m"},
                 {.id = "c2", .default_value = 0.3, .unit = "N.s/m"}},
       .links = {},
       .block = paperboat::BlockDef{.type = "linear-plant",
                                    .label = "Linear plant",
                                    .kind = paperboat::Kind::Source,
                                    .inputs = {{"u", "signal", "N"}},
                                    .outputs = {{"y", "signal", "m"}, {"v", "signal", "m/s"}},
                                    .params = {},
                                    .feedthrough = false},
       .description = "Two masses on springs and dampers, a linear station"}));
  registry.add(paperboat::define_object<MathsModel>(
      "parity",
      {.type = "maths-model",
       .label = "Maths model",
       .role = "body",
       .props = {{.id = "angle_start", .default_value = 0.7, .unit = "rad"},
                 {.id = "damping", .default_value = 0.15, .unit = ""}},
       .links = {},
       .block = paperboat::BlockDef{.type = "maths-model",
                                    .label = "Maths model",
                                    .kind = paperboat::Kind::Source,
                                    .inputs = {{"u", "signal", ""}},
                                    .outputs = {{"angle", "signal", "rad"}, {"mix", "signal", ""}},
                                    .params = {},
                                    .feedthrough = false},
       .description = "A driven pendulum through the C library's maths"}));
}

}  // namespace parity
