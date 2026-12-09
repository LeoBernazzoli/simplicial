#include "paperboat/toolkit/plugin_wire.hpp"

#include <cstring>
#include <limits>

namespace paperboat::toolkit::plugin_wire {

using json = nlohmann::json;

namespace {

std::uint32_t size32(std::size_t n) {
  if (n > std::numeric_limits<std::uint32_t>::max()) throw std::invalid_argument("too large for the plugin wire");
  return static_cast<std::uint32_t>(n);
}

enum : std::uint8_t { kNumber = 0, kVector = 1, kTable = 2, kText = 3 };
enum : std::uint8_t { kMinor = 1, kStop = 2 };

}  // namespace

void Writer::text(std::string_view v) {
  u32(size32(v.size()));
  raw(v.data(), v.size());
}

void Writer::f64s(std::span<const double> v) {
  u32(size32(v.size()));
  raw(v.data(), v.size() * sizeof(double));
}

void Writer::texts(const std::vector<std::string>& v) {
  u32(size32(v.size()));
  for (const auto& s : v) text(s);
}

void Writer::value(const Value& v) {
  if (const auto* number = std::get_if<double>(&v)) {
    u8(kNumber);
    f64(*number);
  } else if (const auto* vector = std::get_if<Vector>(&v)) {
    u8(kVector);
    f64s(*vector);
  } else if (const auto* table = std::get_if<Table>(&v)) {
    u8(kTable);
    u32(size32(table->size()));
    for (const auto& row : *table) f64s(row);
  } else if (const auto* s = std::get_if<std::string>(&v)) {
    u8(kText);
    text(*s);
  } else {
    throw Unsupported("a handle (" + std::get<Handle>(v).kind + ") can't cross into or out of a WebAssembly plugin");
  }
}

void Writer::values(const Values& v) {
  u32(size32(v.size()));
  for (const auto& [id, value_] : v) {
    text(id);
    value(value_);
  }
}

void Writer::config(const Config& v) {
  u32(size32(v.size()));
  for (const auto& [key, value_] : v) {
    text(key);
    text(value_);
  }
}

void Writer::context(const Context& ctx) {
  f64(ctx.t);
  f64(ctx.dt);
  text(ctx.node);
  u8(static_cast<std::uint8_t>((ctx.minor ? kMinor : 0) | (ctx.stop_requested() ? kStop : 0)));
  if (ctx.keys_down) {
    u32(size32(ctx.keys_down->size()));
    for (const auto& k : *ctx.keys_down) text(k);
  } else {
    u32(0);
  }
}

void Reader::raw(void* out, std::size_t n) {
  if (static_cast<std::size_t>(end_ - p_) < n) throw std::invalid_argument("plugin wire: the buffer ends too soon");
  std::memcpy(out, p_, n);  // nan-ok: bytes copied as they are; a NaN crosses with its own bits
  p_ += n;
}

std::uint32_t Reader::count(std::size_t least_each) {
  const std::uint32_t n = u32();
  if (least_each && n > static_cast<std::size_t>(end_ - p_) / least_each)
    throw std::invalid_argument("plugin wire: a list longer than the buffer");
  return n;
}

std::uint8_t Reader::u8() {
  std::uint8_t v;
  raw(&v, sizeof v);
  return v;
}

std::uint32_t Reader::u32() {
  std::uint32_t v;
  raw(&v, sizeof v);
  return v;
}

std::uint64_t Reader::u64() {
  std::uint64_t v;
  raw(&v, sizeof v);
  return v;
}

double Reader::f64() {
  double v;
  raw(&v, sizeof v);
  return v;
}

std::string Reader::text() {
  const std::uint32_t n = count(1);
  std::string s(n, '\0');
  raw(s.data(), n);
  return s;
}

std::vector<double> Reader::f64s() {
  const std::uint32_t n = count(sizeof(double));
  std::vector<double> v(n);
  raw(v.data(), n * sizeof(double));
  return v;
}

std::vector<std::string> Reader::texts() {
  const std::uint32_t n = count(sizeof(std::uint32_t));
  std::vector<std::string> v;
  v.reserve(n);
  for (std::uint32_t i = 0; i < n; ++i) v.push_back(text());
  return v;
}

Value Reader::value() {
  switch (u8()) {
    case kNumber: return f64();
    case kVector: return f64s();
    case kTable: {
      const std::uint32_t rows = count(sizeof(std::uint32_t));
      Table t;
      t.reserve(rows);
      for (std::uint32_t i = 0; i < rows; ++i) t.push_back(f64s());
      return t;
    }
    case kText: return text();
    default: throw std::invalid_argument("plugin wire: a value of an unknown kind");
  }
}

Values Reader::values() {
  const std::uint32_t n = count(sizeof(std::uint32_t) + 1);
  Values v;
  for (std::uint32_t i = 0; i < n; ++i) {
    std::string id = text();
    v[std::move(id)] = value();
  }
  return v;
}

Config Reader::config() {
  const std::uint32_t n = count(2 * sizeof(std::uint32_t));
  Config c;
  for (std::uint32_t i = 0; i < n; ++i) {
    std::string key = text();
    c[std::move(key)] = text();
  }
  return c;
}

ContextData Reader::context() {
  ContextData c;
  c.t = f64();
  c.dt = f64();
  c.node = text();
  const std::uint8_t flags = u8();
  c.minor = (flags & kMinor) != 0;
  c.stop = (flags & kStop) != 0;
  for (auto& k : texts()) c.keys.insert(std::move(k));
  return c;
}

// --- the catalog ----------------------------------------------------------------------------

namespace {

json port_json(const PortDef& p) {
  json j = {{"id", p.id}, {"type", p.type}, {"unit", p.unit}, {"broadcast", p.broadcast}, {"matrix", p.matrix}};
  j["dimension"] = p.dimension ? json(*p.dimension) : json(nullptr);
  json components = json::array();
  for (const auto& c : p.components) components.push_back({{"id", c.id}, {"unit", c.unit}});
  j["components"] = std::move(components);
  return j;
}

PortDef port_from(const json& j) {
  PortDef p;
  p.id = j.at("id").get<std::string>();
  p.type = j.at("type").get<std::string>();
  p.unit = j.at("unit").get<std::string>();
  p.broadcast = j.at("broadcast").get<bool>();
  p.matrix = j.at("matrix").get<bool>();
  if (!j.at("dimension").is_null()) p.dimension = j.at("dimension").get<std::size_t>();
  for (const auto& c : j.at("components"))
    p.components.push_back({c.at("id").get<std::string>(), c.at("unit").get<std::string>()});
  return p;
}

json ports_json(const std::vector<PortDef>& ports) {
  json out = json::array();
  for (const auto& p : ports) out.push_back(port_json(p));
  return out;
}

std::vector<PortDef> ports_from(const json& j) {
  std::vector<PortDef> out;
  for (const auto& p : j) out.push_back(port_from(p));
  return out;
}

json param_json(const ParamDef& p) {
  return {{"id", p.id},           {"type", p.type}, {"default", p.default_value}, {"text", p.default_text},
          {"options", p.options}, {"unit", p.unit}};
}

ParamDef param_from(const json& j) {
  ParamDef p;
  p.id = j.at("id").get<std::string>();
  p.type = j.at("type").get<std::string>();
  p.default_value = j.at("default").get<double>();
  p.default_text = j.at("text").get<std::string>();
  p.options = j.at("options").get<std::vector<std::string>>();
  p.unit = j.at("unit").get<std::string>();
  return p;
}

Kind kind_from(const std::string& name) {
  for (const Kind k : {Kind::Source, Kind::Probe, Kind::Function, Kind::Monitor})
    if (to_string(k) == name) return k;
  throw std::invalid_argument("plugin catalog: no block kind \"" + name + "\"");
}

}  // namespace

json def_json(const BlockDef& d) {
  json params = json::array();
  for (const auto& p : d.params) params.push_back(param_json(p));
  json forms = json::array();
  for (const auto& f : d.forms)
    forms.push_back({{"name", f.name}, {"inputs", ports_json(f.inputs)}, {"outputs", ports_json(f.outputs)}});
  json view = {{"glyph", d.view.glyph}, {"value", d.view.value}, {"icon", d.view.icon}};
  view["compact"] = d.view.compact ? json(*d.view.compact) : json(nullptr);
  json j = {{"type", d.type},
            {"label", d.label},
            {"kind", to_string(d.kind)},
            {"inputs", ports_json(d.inputs)},
            {"outputs", ports_json(d.outputs)},
            {"params", std::move(params)},
            {"instrument", d.instrument},
            {"whole_vector", d.whole_vector},
            {"sample_per_input", d.sample_per_input},
            {"forms", std::move(forms)},
            {"ports_from", d.ports_from},
            {"inputs_from", d.inputs_from},
            {"outputs_from", d.outputs_from},
            {"elementwise", d.elementwise},
            {"feedthrough", d.feedthrough},
            {"description", d.description},
            {"view", std::move(view)},
            {"flows", d.flows},
            {"interactive", d.interactive},
            {"sample_time", d.sample_time}};
  j["cacheable"] = d.cacheable ? json(*d.cacheable) : json(nullptr);
  return j;
}

BlockDef def_from_json(const json& j) {
  BlockDef d;
  d.type = j.at("type").get<std::string>();
  d.label = j.at("label").get<std::string>();
  d.kind = kind_from(j.at("kind").get<std::string>());
  d.inputs = ports_from(j.at("inputs"));
  d.outputs = ports_from(j.at("outputs"));
  for (const auto& p : j.at("params")) d.params.push_back(param_from(p));
  d.instrument = j.at("instrument").get<std::string>();
  d.whole_vector = j.at("whole_vector").get<bool>();
  d.sample_per_input = j.at("sample_per_input").get<bool>();
  for (const auto& f : j.at("forms"))
    d.forms.push_back({f.at("name").get<std::string>(), ports_from(f.at("inputs")), ports_from(f.at("outputs"))});
  d.ports_from = j.at("ports_from").get<std::string>();
  d.inputs_from = j.at("inputs_from").get<std::string>();
  d.outputs_from = j.at("outputs_from").get<std::string>();
  d.elementwise = j.at("elementwise").get<bool>();
  d.feedthrough = j.at("feedthrough").get<bool>();
  d.description = j.at("description").get<std::string>();
  const json& view = j.at("view");
  if (!view.at("compact").is_null()) d.view.compact = view.at("compact").get<bool>();
  d.view.glyph = view.at("glyph").get<std::string>();
  d.view.value = view.at("value").get<std::string>();
  d.view.icon = view.at("icon");
  if (!j.at("cacheable").is_null()) d.cacheable = j.at("cacheable").get<bool>();
  d.flows = j.at("flows").get<std::vector<std::string>>();
  d.interactive = j.at("interactive").get<bool>();
  d.sample_time = j.at("sample_time").get<std::string>();
  return d;
}

json template_json(const Template& t) {
  json config = json::object();
  for (const auto& [key, value] : t.config) config[key] = value;
  return {{"name", t.name},
          {"def", def_json(t.def)},
          {"config", std::move(config)},
          {"extendable", t.extendable},
          {"abstract", t.abstract},
          {"checks", static_cast<bool>(t.check)},
          {"makes", t.make        ? "block"
                    : t.make_step ? "step"
                                  : ""}};
}

Template template_from_json(const json& j) {
  Template t;
  t.name = j.at("name").get<std::string>();
  t.def = def_from_json(j.at("def"));
  for (const auto& [key, value] : j.at("config").items()) t.config[key] = value.get<std::string>();
  t.extendable = j.at("extendable").get<bool>();
  t.abstract = j.at("abstract").get<bool>();
  return t;
}

}  // namespace paperboat::toolkit::plugin_wire
