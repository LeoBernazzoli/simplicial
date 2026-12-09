#include "http.hpp"

#include <algorithm>
#include <cctype>
#include <map>
#include <sstream>

namespace paperboat::core::web {

std::string content_type(const fs::path& file) {
  static const std::map<std::string, std::string> types = {{".html", "text/html; charset=utf-8"},
                                                           {".js", "text/javascript; charset=utf-8"},
                                                           {".mjs", "text/javascript; charset=utf-8"},
                                                           {".css", "text/css; charset=utf-8"},
                                                           {".json", "application/json"},
                                                           {".svg", "image/svg+xml"},
                                                           {".png", "image/png"},
                                                           {".jpg", "image/jpeg"},
                                                           {".jpeg", "image/jpeg"},
                                                           {".gif", "image/gif"},
                                                           {".webp", "image/webp"},
                                                           {".woff2", "font/woff2"},
                                                           {".wasm", "application/wasm"},
                                                           {".txt", "text/plain; charset=utf-8"}};
  auto it = types.find(file.extension().string());
  return it == types.end() ? "application/octet-stream" : it->second;
}

ix::HttpResponsePtr respond(int status, const std::string& type, std::string body);

// A refusal of the catalogue's (web/src/messages.ts): its words as the body, its id in X-Paperboat-Msg, which the
// page reads for the toast's Learn more.
ix::HttpResponsePtr refuse(int status, const Said& said) {
  auto r = respond(status, "text/plain", std::string(said.what()) + "\n");
  r->headers["X-Paperboat-Msg"] = said.id;
  return r;
}

ix::HttpResponsePtr respond(int status, const std::string& type, std::string body) {
  ix::WebSocketHttpHeaders headers;
  headers["Content-Type"] = type;
  headers["Cache-Control"] = "no-cache";
  static const std::map<int, std::string> reasons = {
      {200, "OK"},          {202, "Accepted"},           {400, "Bad Request"}, {403, "Forbidden"},
      {404, "Not Found"},   {405, "Method Not Allowed"}, {409, "Conflict"},    {500, "Internal Server Error"},
      {502, "Bad Gateway"}, {503, "Service Unavailable"}};
  const auto reason = reasons.find(status);
  return std::make_shared<ix::HttpResponse>(status, reason == reasons.end() ? "Error" : reason->second,
                                            ix::HttpErrorCode::Ok, headers, std::move(body));
}

std::string decode(const std::string& uri) {
  std::string out;
  for (std::size_t i = 0; i < uri.size(); ++i) {
    if (uri[i] == '%' && i + 2 < uri.size() && std::isxdigit(static_cast<unsigned char>(uri[i + 1])) &&
        std::isxdigit(static_cast<unsigned char>(uri[i + 2]))) {
      out += static_cast<char>(std::stoi(uri.substr(i + 1, 2), nullptr, 16));
      i += 2;
    } else {
      out += uri[i];
    }
  }
  return out;
}

// One query parameter, decoded (`?hub=…&path=…`); "" when it isn't there.
std::string query(const std::string& uri, const std::string& name) {
  const auto q = uri.find('?');
  if (q == std::string::npos) return "";
  std::stringstream in(uri.substr(q + 1));
  for (std::string pair; std::getline(in, pair, '&');) {
    if (!pair.starts_with(name + "=")) continue;
    std::string v = pair.substr(name.size() + 1);
    std::replace(v.begin(), v.end(), '+', ' ');  // the page's URLSearchParams: a space is '+', a '+' is %2B
    return decode(v);
  }
  return "";
}

bool from_here(const std::string& remote) {
  return remote == "127.0.0.1" || remote == "::1" || remote == "::ffff:127.0.0.1";
}

// This computer's name in a Host header or an Origin's host: localhost, 127.0.0.1 or [::1], with any port or none.
bool local_name(std::string_view host) {
  bool known = false;
  for (const std::string_view name : {"localhost", "127.0.0.1", "[::1]"})
    if (host.starts_with(name)) {
      host.remove_prefix(name.size());
      known = true;
      break;
    }
  return known && (host.empty() || (host.size() > 1 && host.front() == ':' &&
                                    host.find_first_not_of("0123456789", 1) == std::string_view::npos));
}

// Asked by its name on this computer: not by another site's name that its DNS rebinds to 127.0.0.1, which a
// browser takes for that site's own origin and lets it read and send anything (#136).
bool local_host(const ix::WebSocketHttpHeaders& headers) {
  const auto host = headers.find("Host");
  return host != headers.end() && local_name(host->second);
}

// A WebSocket a page on this computer opens, or a program: Julix and the SDKs send no Origin, IXWebSocket sends
// its own address (ws://127.0.0.1:<port>). Never another site's page, which a browser lets open ws://localhost as
// freely as its own (#173).
bool local_origin(const ix::WebSocketHttpHeaders& headers) {
  const auto origin = headers.find("Origin");
  if (origin == headers.end()) return true;
  std::string_view o = origin->second;
  for (const std::string_view scheme : {"http://", "ws://"})
    if (o.starts_with(scheme)) return local_name(o.substr(scheme.size()));
  return false;
}

// The one check every request and WebSocket of both servers passes first: asked by this computer's name, and
// not from another site's page (#136, #173, #175). A server here is for this computer only: a station listens on
// 127.0.0.1, the page server there by default.
bool this_computer(const ix::WebSocketHttpHeaders& headers) { return local_host(headers) && local_origin(headers); }

bool from_page(const ix::HttpRequestPtr& request) {
  return request->headers.find("X-Paperboat-Page") != request->headers.end();
}

}  // namespace paperboat::core::web
