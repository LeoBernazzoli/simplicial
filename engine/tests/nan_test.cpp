// The NaN rule (#255): the run core never reads a NaN's sign or payload, so a run gives the same bits wherever
// the module runs. Two NaNs are the same number, and any NaN prints as "nan".
#include <catch2/catch_test_macros.hpp>

#include <bit>
#include <cstdint>
#include <limits>

#include "paperboat/core/cache.hpp"
#include "paperboat/toolkit/number.hpp"

namespace tk = paperboat::toolkit;

namespace {
const double kNan = std::numeric_limits<double>::quiet_NaN();
const double kNegativeNan = -kNan;
const double kPayloadNan = std::bit_cast<double>(std::uint64_t{0x7ff8000000000123});
template <class T>
concept prints_as_integer = requires(T v) { tk::integer_text(v); };
}  // namespace

TEST_CASE("NaNs of any sign or payload are the same number; other numbers by their bits") {
  CHECK(tk::same_number(kNan, kNegativeNan));
  CHECK(tk::same_number(kNan, kPayloadNan));
  CHECK(tk::same_number(1.5, 1.5));
  CHECK_FALSE(tk::same_number(0.0, -0.0));  // a signed zero is a number: its sign is part of the result
  CHECK_FALSE(tk::same_number(kNan, 1.0));
}

TEST_CASE("the run cache takes NaNs of any sign or payload as the same value (#255)") {
  using paperboat::core::same_value;
  CHECK(same_value(tk::Value(kNan), tk::Value(kNegativeNan)));
  CHECK(same_value(tk::Value(tk::Vector{1.0, kNan}), tk::Value(tk::Vector{1.0, kPayloadNan})));
  CHECK(same_value(tk::Value(tk::Table{{kNegativeNan}}), tk::Value(tk::Table{{kNan}})));
  CHECK_FALSE(same_value(tk::Value(0.0), tk::Value(-0.0)));
}

TEST_CASE("a NaN prints as nan whatever its sign; other numbers as printf's %g") {
  CHECK(tk::number_text(kNan) == "nan");
  CHECK(tk::number_text(kNegativeNan) == "nan");
  CHECK(tk::number_text(kPayloadNan, 4) == "nan");
  CHECK(tk::number_text(0.1) == "0.1");
  CHECK(tk::number_text(1.0 / 3.0, 4) == "0.3333");
  CHECK(tk::number_text(-std::numeric_limits<double>::infinity()) == "-inf");
}

TEST_CASE("an integer prints as std::to_string does; integer_text takes integers only") {
  CHECK(tk::integer_text(42) == "42");
  CHECK(tk::integer_text(std::size_t{7}) == "7");
  CHECK(tk::integer_text(-3L) == "-3");
  STATIC_CHECK(prints_as_integer<int>);
  STATIC_CHECK_FALSE(prints_as_integer<double>);  // a double would print "-nan" for a negative NaN
}
