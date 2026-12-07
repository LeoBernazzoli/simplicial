#pragma once

// Templates: reusable blocks that a domain descriptor refers to by name, such as
// "math/gain". A template is a BlockDef plus a factory for instances.

#include <functional>
#include <memory>
#include <string>
#include <string_view>
#include <type_traits>
#include <vector>

#include "paperboat/toolkit/analysis.hpp"
#include "paperboat/toolkit/block.hpp"
#include "paperboat/toolkit/model.hpp"
#include "paperboat/toolkit/station.hpp"

namespace paperboat::toolkit {

struct Template {
  std::string name;  // "<package>/<block>", e.g. "math/gain"
  BlockDef def;      // def.type is the default type id in a catalog ("pid")
  // Descriptor-time settings this template accepts, with their defaults (e.g. key → "Space").
  Config config;
  // A parent for definitions in TOML: `extendable` lets a definition that `use`s it add
  // params of its own (and set any config); `abstract` keeps it out of `import` (it is
  // only a parent); `check` validates a definition on it at load (an expression that
  // doesn't compile, say), throwing std::exception with what's wrong.
  bool extendable = false;
  bool abstract = false;
  std::function<void(const BlockDef& def, const Config& config)> check;
  // Make an instance. `params` holds every number param in def.params; `config` every key
  // in `config` plus every text param (a "key" param) by its id.
  // A template sets one of the two: `make` for a signal block, `make_step` for a block on
  // a Step flow's path (one with step ports).
  std::function<std::unique_ptr<Block>(const Values& params, const Config& config)> make;
  std::function<std::unique_ptr<Step>(const Values& params, const Config& config)> make_step;
};

// A station template: a reusable station object type, such as "opencv/image".
struct StationTemplate {
  std::string name;  // "<package>/<object>"
  ObjectDef def;
  // Make an instance. `props` holds every prop in def.props.
  std::function<std::unique_ptr<StationObject>(const Values& props)> make;
};

// A Modelica connector class definition registered by a package or domain (§4).
struct ConnectorEntry {
  std::string package = {};
  std::string name = {};         // Modelica class short name, e.g. "Pin" or "RealInput"
  nlohmann::json def = nullptr;  // ConnectorDef JSON object
};

class Registry {
 public:
  void add(Template t);  // throws std::invalid_argument on a duplicate name
  void add(StationTemplate t);
  void add_connector(std::string package, std::string name, nlohmann::json def);
  void add(AnalysisTemplate t);  // throws std::invalid_argument on a duplicate name
  const AnalysisTemplate* find_analysis(std::string_view name) const;
  // The analyses of one package, in the order they were added.
  std::vector<const AnalysisTemplate*> analyses(std::string_view package) const;
  const Template* find(std::string_view name) const;
  const StationTemplate* find_object(std::string_view name) const;
  // The station templates of one package, in the order they were added.
  std::vector<const StationTemplate*> objects(std::string_view package) const;
  // The connector definitions of one package, in the order they were added.
  std::vector<const ConnectorEntry*> connectors(std::string_view package) const;
  std::vector<const Template*> all() const;  // sorted by name
  // The templates of one package ("base"), in the order they were added.
  std::vector<const Template*> package(std::string_view name) const;
  std::vector<std::string> packages() const;  // names, sorted
  // A package's flow types (#9): every template of `package` that names none of its own
  // gets `flows` (its toolkit.toml's `flows`). Throws std::invalid_argument on an unknown one.
  void default_flows(std::string_view package, const std::vector<std::string>& flows);

 private:
  std::vector<Template> templates_;
  std::vector<StationTemplate> objects_;
  std::vector<ConnectorEntry> connectors_;
  std::vector<AnalysisTemplate> analyses_;
};

// Defining a block or station object in code: a domain's own, or a package's. `B` derives
// from Block or Step and is constructed from (params, config), (params) or nothing; `O`
// derives from StationObject and is constructed from (props) or nothing. The template is
// named "<package>/<def.type>"; a domain registers its own under its domain name, and its
// descriptor gets them without listing them.
//
//   registry.add(define_block<Count>("parts", {.type = "count", .label = "Count parts",
//                                              .inputs = {{"mask", "image"}}, .outputs = {{"total"}}}));
template <class T, class Base>
std::unique_ptr<Base> construct(const Values& params, const Config& config) {
  if constexpr (std::is_constructible_v<T, const Values&, const Config&>) return std::make_unique<T>(params, config);
  else if constexpr (std::is_constructible_v<T, const Values&>) return std::make_unique<T>(params);
  else return std::make_unique<T>();
}

// A block on Values (#258): deprecated, removed at 1.0. A block whose ports are all numbers derives from NumericBlock
// (block.hpp); one with vector, table, text or handle ports says it needs Values with
// `static constexpr bool values_ports = true;`, and keeps Block's Values forms.
template <class B>
concept values_ports_declared = requires {
  requires B::values_ports;
};
template <class B>
concept values_block =
    std::is_base_of_v<Block, B> && !std::is_base_of_v<NumericBlock, B> && !values_ports_declared<B>;
// A Model on Values (#258): deprecated, removed at 1.0. A Model derives from NumericModel (model.hpp).
template <class O>
concept values_model = std::is_base_of_v<Model, O> && !std::is_base_of_v<NumericModel, O>;

// define_block<B>(package, def, config = {}) and define_object<O>(package, def) are variable templates, objects called
// like functions, so that a Values block's or Model's deprecation is on the name the station writes, define_block<B>,
// and the compiler says it at the station's line, naming B (#329). A warning raised inside this header is dropped for
// a station built against the installed SDK (its headers are -isystem), and GCC drops one on a deprecated function
// whose arguments brace-initialise a vector (`.inputs = {{"u"}}`, as nearly every call does); a deprecated variable is
// named before its arguments are read.
#ifdef PAPERBOAT_ALLOW_VALUES_BLOCKS  // the engine's own tests and bench, which run Values blocks on purpose until 1.0
#define PAPERBOAT_VALUES_DEPRECATED(why)
#else
#define PAPERBOAT_VALUES_DEPRECATED(why) [[deprecated(why)]]
#endif

namespace detail {
template <class B>
struct BlockDefiner {
  Template operator()(const std::string& package, BlockDef def, Config config = {}) const {
    static_assert(std::is_base_of_v<Block, B> || std::is_base_of_v<Step, B>, "B must derive from Block or Step");
    Template t;
    t.name = package + "/" + def.type;
    t.def = std::move(def);
    t.config = std::move(config);
    if constexpr (std::is_base_of_v<Step, B>) {
      t.make_step = &construct<B, Step>;
      if (t.def.flows.empty()) t.def.flows = {"step"};  // a step on a path: a Step flow's, unless it says
    } else {
      t.make = &construct<B, Block>;
    }
    return t;
  }
};

template <class O>
struct ObjectDefiner {
  StationTemplate operator()(const std::string& package, ObjectDef def) const {
    static_assert(std::is_base_of_v<StationObject, O>, "O must derive from StationObject");
    StationTemplate t;
    t.name = package + "/" + def.type;
    t.def = std::move(def);
    if constexpr (std::is_base_of_v<NumericModel, O>) {  // its ports: its linked block's
      std::vector<std::string> inputs, outputs;
      if (t.def.block) {
        for (const auto& p : t.def.block->inputs) inputs.push_back(p.id);
        for (const auto& p : t.def.block->outputs) outputs.push_back(p.id);
      }
      t.make = [inputs, outputs](const Values& props) -> std::unique_ptr<StationObject> {
        auto made = construct<O, O>(props, {});
        made->set_ports(inputs, outputs);
        return made;
      };
    } else {
      t.make = [](const Values& props) { return construct<O, StationObject>(props, {}); };
    }
    return t;
  }
};
}  // namespace detail

template <class B>
inline constexpr detail::BlockDefiner<B> define_block{};
template <class B>
  requires values_block<B>
PAPERBOAT_VALUES_DEPRECATED(
    "a Values block: derive it from paperboat::NumericBlock (the span forms step_into, outputs_into, …), or, if it has "
    "vector, table, text or handle ports, declare `static constexpr bool values_ports = true;`. Values blocks of numbers "
    "are removed at 1.0 (simplicial#258)")
inline constexpr detail::BlockDefiner<B> define_block<B>{};

template <class O>
inline constexpr detail::ObjectDefiner<O> define_object{};
template <class O>
  requires values_model<O>
PAPERBOAT_VALUES_DEPRECATED(
    "a Values Model: derive it from paperboat::NumericModel (the span forms derivatives_into, outputs_into, …). "
    "Values Models are removed at 1.0 (simplicial#258)")
inline constexpr detail::ObjectDefiner<O> define_object<O>{};
#undef PAPERBOAT_VALUES_DEPRECATED

// Every built-in template.
const Registry& builtins();

}  // namespace paperboat::toolkit
