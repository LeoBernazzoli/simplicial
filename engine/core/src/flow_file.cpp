// A flow file's start (#253) and --var over the default variables: what a headless run (--run) starts from, read
// as the page reads a .psf. Part of the run core, so a station module (ABI 2, paperboat#301) reads it the same way.
#include <algorithm>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include <paperboat/toolkit/descriptor.hpp>

#include "paperboat/core/page.hpp"

namespace paperboat::core {

// `vars` (name, text) set over the variable list `list`, each value read as its variable's type.
json set_variables(json list, const std::vector<std::pair<std::string, std::string>>& vars) {
  for (const auto& [name, text] : vars) {
    auto it = std::ranges::find_if(list, [&](const json& v) { return v.at("name") == name; });
    if (it == list.end()) {
      std::string known;
      for (const auto& v : list) known += (known.empty() ? "" : ", ") + v.at("name").get<std::string>();
      throw std::invalid_argument("--var " + name + ": no such variable" +
                                  (known.empty() ? "" : " (this station has " + known + ")"));
    }
    const auto type = it->at("type").get<std::string>();
    json value = text;
    if (type == "number") {
      std::size_t used = 0;
      double x = 0;
      try {
        x = std::stod(text, &used);
      } catch (const std::exception&) {
        used = 0;
      }
      if (used == 0 || used != text.size())
        throw std::invalid_argument("--var " + name + ": a number, not \"" + text + "\"");
      value = x;
    } else if (type == "boolean") {
      if (text != "true" && text != "false")
        throw std::invalid_argument("--var " + name + ": true or false, not \"" + text + "\"");
      value = text == "true";
    }
    it->erase("expr");  // a formula's value set by hand
    (*it)["value"] = std::move(value);
  }
  return list;
}

json with_vars(const toolkit::Catalog& catalog, const std::vector<std::pair<std::string, std::string>>& vars) {
  return set_variables(catalog.variables.empty() ? json::array() : json::parse(catalog.variables), vars);
}

namespace {

// A part of a flow file that must have a shape: refused with where it is (#253).
void expect(bool ok, const std::string& what) {
  if (!ok) throw std::invalid_argument("flow file: " + what);
}

// A variable list: objects with a name.
void expect_variables(const json& list, const std::string& where) {
  expect(list.is_array(), where + " is not a list");
  for (const auto& v : list)
    expect(v.is_object() && v.contains("name") && v["name"].is_string(),
           where + " has an entry that is not a variable");
}

json part(const json& in, const char* key, json fallback) {
  return in.contains(key) && !in[key].is_null() ? in[key] : std::move(fallback);
}

FlowStart read_flow(const toolkit::Catalog& catalog, const json& psf) {
  FlowStart start{.graph = json::parse(catalog.graph),
                  .station = catalog.station.empty() ? json() : json::parse(catalog.station),
                  .variables = catalog.variables.empty() ? json::array() : json::parse(catalog.variables)};
  if (psf.is_null()) return start;
  expect(psf.is_object(), "not an object");
  const json version = part(psf, "paperboat", 0);
  expect(version.is_number_integer() && version.get<long long>() >= 0, "\"paperboat\" is not a format number");
  const auto format = version.get<long long>();
  if (format > 1)
    throw std::invalid_argument("flow file format " + std::to_string(format) + " is newer than this station reads (1)");
  if (psf.contains("flow") && psf["flow"].is_object()) {
    // the graph's shape too (#297): a node's id and type are text, read as such on the way to the run
    const json& flow = psf["flow"];
    const json nodes = part(flow, "nodes", json::array()), edges = part(flow, "edges", json::array());
    expect(nodes.is_array(), "\"flow.nodes\" is not a list");
    for (const auto& n : nodes)
      expect(n.is_object() && n.contains("id") && n["id"].is_string() && n.contains("type") && n["type"].is_string(),
             "\"flow.nodes\" has a node that is not an object with a text id and type");
    expect(edges.is_array(), "\"flow.edges\" is not a list");
    start.graph = flow;
  }
  if (psf.contains("run") && psf["run"].is_object()) start.run = psf["run"];
  const json own = part(psf, "variables", json::array());
  expect_variables(own, "\"variables\"");
  const auto find_var = [](json& list, const std::string& name) {
    return std::ranges::find_if(list, [&](const json& v) { return v["name"] == name; });
  };
  if (format ==
      0) {  // full copies, read as upgrade() in web/src/project.ts: the station's variables the file leaves out are kept
    if (psf.contains("station_objects")) start.station = psf["station_objects"];
    for (const auto& v : own) {
      auto it = find_var(start.variables, v["name"].get<std::string>());
      if (it == start.variables.end()) start.variables.push_back(v);
      else *it = v;
    }
    return start;
  }
  // Format 1: the overrides over the station's starter, as the page applies them (web/src/project.ts applyOverrides).
  // Format 0's full copies in a file that says 1 (a hand-written one): left out, with a word (#304).
  if (psf.contains("station_objects"))
    start.misfits.push_back(
        "station_objects: format 1 reads the Station's changes from \"overrides\", not \"station_objects\" (format 0's)");
  const json overrides = part(psf, "overrides", json::object());
  expect(overrides.is_object(), "\"overrides\" is not an object");
  const json variable_changes = part(overrides, "variables", json::object());
  const json changed = part(overrides, "objects", json::object());
  const json added = part(overrides, "added", json::array());
  const json removed = part(overrides, "removed", json::array());
  expect(variable_changes.is_object(), "\"overrides.variables\" is not an object");
  expect(changed.is_object(), "\"overrides.objects\" is not an object");
  for (const auto& [id, o] : changed.items()) {
    expect(o.is_object(), "\"overrides.objects." + id + "\" is not an object");
    expect(part(o, "props", json::object()).is_object(), "\"overrides.objects." + id + ".props\" is not an object");
    expect(part(o, "links", json::object()).is_object(), "\"overrides.objects." + id + ".links\" is not an object");
  }
  expect(added.is_array(), "\"overrides.added\" is not a list");
  for (const auto& o : added)
    expect(o.is_object() && o.contains("id") && o["id"].is_string() && o.contains("type") && o["type"].is_string(),
           "\"overrides.added\" has an entry that is not an object with an id and a type");
  expect(removed.is_array() && std::ranges::all_of(removed, [](const json& r) { return r.is_string(); }),
         "\"overrides.removed\" is not a list of ids");

  for (const auto& [name, change] : variable_changes.items()) {
    auto it = find_var(start.variables, name);
    if (it == start.variables.end()) {
      start.misfits.push_back("variables." + name + ": the station has no variable " + name);
    } else if (!change.is_object()) {
      (*it)["value"] = change;
    } else {
      for (const auto& [key, value] : change.items()) {
        if (value.is_null()) it->erase(key);
        else (*it)[key] = value;
      }
    }
  }
  if (!start.station.is_object() || !start.station.contains("objects") || !start.station["objects"].is_array()) {
    for (const auto& [id, o] : changed.items())
      start.misfits.push_back("objects." + id + ": the station has no objects");
    for (const auto& o : added)
      start.misfits.push_back("added." + o["id"].get<std::string>() + ": the station has no objects");
  } else {
    const auto id_of = [](const json& o) { return o.is_object() ? o.value("id", "") : std::string(); };
    json objects = json::array();
    for (const auto& o : start.station["objects"])
      if (std::ranges::none_of(removed, [&](const json& r) { return r == id_of(o); })) objects.push_back(o);
    const auto def_of = [&](const std::string& type) -> const toolkit::ObjectDef* {
      for (const auto& e : catalog.objects)
        if (e.def.type == type) return &e.def;
      return nullptr;
    };
    for (const auto& [id, o] : changed.items()) {
      auto it = std::ranges::find_if(objects, [&](const json& x) { return id_of(x) == id; });
      if (it == objects.end()) {
        start.misfits.push_back("objects." + id + ": no object " + id);
        continue;
      }
      const toolkit::ObjectDef* def = def_of(it->value("type", ""));
      const json props = part(o, "props", json::object()), links = part(o, "links", json::object());
      for (const auto& [k, value] : props.items()) {
        if (def && std::ranges::none_of(def->props, [&](const auto& p) { return p.id == k; })) {
          start.misfits.push_back("objects." + id + "." + k + ": " + id + " has no property " + k);
        } else {
          (*it)["props"][k] = value;
        }
      }
      for (const auto& [k, to] : links.items()) {
        if (def && std::ranges::find(def->links, k) == def->links.end()) {
          start.misfits.push_back("objects." + id + "." + k + ": " + id + " has no link " + k);
        } else if (to.is_null()) {
          if (it->contains("links") && (*it)["links"].is_object()) (*it)["links"].erase(k);
        } else {
          (*it)["links"][k] = to;
        }
      }
      if (o.contains("pos") && !o["pos"].is_null()) (*it)["pos"] = o["pos"];  // as the page: no pos, no place
    }
    for (const auto& o : added) {
      const std::string id = o["id"].get<std::string>(), type = o["type"].get<std::string>();
      if (std::ranges::any_of(objects, [&](const json& x) { return id_of(x) == id; })) {
        start.misfits.push_back("added." + id + ": the station has its own " + id);
      } else if (!def_of(type)) {
        start.misfits.push_back("added." + id + ": the station has no " + type + " objects");
      } else {
        objects.push_back(o);
      }
    }
    start.station["objects"] = std::move(objects);
  }
  for (const auto& v : own) start.variables.push_back(v);  // the flow's own, after the station's
  return start;
}

}  // namespace

FlowStart flow_start(const toolkit::Catalog& catalog, const json& psf) {
  try {
    return read_flow(catalog, psf);
  } catch (const json::exception& err) {  // a shape not checked above: still a message, never an abort
    throw std::invalid_argument(std::string("flow file: ") + err.what());
  }
}

}  // namespace paperboat::core
