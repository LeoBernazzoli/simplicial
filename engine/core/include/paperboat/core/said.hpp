// A message of Simplicial's catalogue (web/src/messages.ts, paperboat-ui docs/export.md), said by the engine: its
// words filled in from messages.hpp, which `npm run docs:export` writes from the catalogue, so the words live in one
// place. The page's server answers a refusal as text with the id in X-Paperboat-Msg; a session's error log line
// carries it as `msg`. The page's toast of one has Learn more on the id's page in the docs.
#pragma once

#include <initializer_list>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>

#include "paperboat/core/messages.hpp"

namespace paperboat::core {

/** A refusal or failure with its catalogue id: what() is its words. */
struct Said : std::runtime_error {
  std::string id;
  Said(std::string id_, const std::string& words) : std::runtime_error(words), id(std::move(id_)) {}
};

using SaidValues = std::initializer_list<std::pair<std::string_view, std::string>>;

/** A message's words, its {values} filled in; an id the catalogue lacks is a bug (the tests read every one). */
inline std::string words(std::string_view id, SaidValues values = {}) {
  for (const auto& m : messages::all) {
    if (m.id != id) continue;
    std::string out;
    const std::string_view t = m.title;
    for (std::size_t i = 0; i < t.size();) {
      const auto open = t.find('{', i), close = open == std::string_view::npos ? open : t.find('}', open);
      if (close == std::string_view::npos) { out.append(t.substr(i)); break; }
      out.append(t.substr(i, open - i));
      const auto key = t.substr(open + 1, close - open - 1);
      bool filled = false;
      for (const auto& [k, v] : values) if (k == key) { out += v; filled = true; break; }
      if (!filled) out.append(t.substr(open, close - open + 1));
      i = close + 1;
    }
    return out;
  }
  throw std::logic_error("no message " + std::string(id) + " in web/src/messages.ts");
}

/** The message as an exception: `throw say("simplicial.msg.no-folder", {{"path", dir}})`. */
inline Said say(std::string_view id, SaidValues values = {}) { return Said(std::string(id), words(id, values)); }

}  // namespace paperboat::core
