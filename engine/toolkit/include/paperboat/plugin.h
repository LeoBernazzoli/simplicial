/* paperboat/plugin.h: the toolkit plugin ABI (simplicial#412), version PB_PLUGIN_ABI.
 *
 * What a toolkit's WebAssembly plugin (<name>.plugin.wasm, a WASI reactor) exports, so a host (simplicial-engine,
 * the scratchpad) can use the toolkit's blocks without a native build: the templates its register_<name> adds, and
 * their instances' calls. The module side is engine/toolkit/src/plugin_module.cpp, linked with the toolkit's own code
 * (paperboat_add_toolkit_plugin); a native build has it too, for tests.
 *
 * Conventions:
 * - Calls return PB_PLUGIN_OK (0), a handle (> 0, pb_plugin_make) or a status < 0. After a status < 0,
 *   pb_plugin_error() says what went wrong.
 * - A call that answers writes its answer to the result buffer (pb_plugin_result, pb_plugin_result_size), owned by
 *   the module and valid until the next call.
 * - What goes in is one buffer the host writes with pb_plugin_alloc and frees with pb_plugin_free. Both directions
 *   use the wire format of paperboat/toolkit/plugin_wire.hpp: little-endian u8, u32, u64 and f64, text as a u32 length
 *   and UTF-8, lists as a u32 count and their items, values (a Value: number, vector, table or text; a Handle never
 *   crosses) tagged. The catalog alone is JSON.
 * - One thread. Handles are the module's own; any number may be open at once.
 * - Nothing is written to stdout. A block's logs, progress, metrics and monitor states reach the host through the
 *   module's imports (below), during the call that makes them.
 * - Doubles cross as their bits. Under WebAssembly a NaN's sign and payload differ by CPU: a host compares two NaNs as
 *   equal and never compares their bits.
 *
 * What ABI 1 carries: blocks (Block, NumericBlock) and steps (Step), with their templates (extendable, abstract and
 * check included). Not station objects, models, domain states, executors, analyses or connectors: a toolkit that
 * registers one has no plugin module (pb_plugin_catalog fails naming it) and keeps its native plugin. Within a call,
 * a block's Context has t, dt, its node, minor, keys and a stop already asked for; not the run's variables (variable()
 * is null), a domain state or frames (dropped), and a stop asked for during the call is seen by the next one.
 *
 * In WebAssembly every pointer and size_t is an i32 offset into the module's exported memory, int32_t and uint32_t are
 * i32, double is f64. The module imports, from "paperboat_plugin" (pb_plugin_host natively, below):
 *   log: (i32 level, i32 level_size, i32 text, i32 text_size)
 *   progress: (f64 fraction)
 *   metric: (i32 series, i32 series_size, i32 has_x, f64 x, f64 y, i32 unit, i32 unit_size)
 *   monitor_state: (i32 state, f64 value, i32 port, i32 port_size)        state: 0 ok, 1 warn, 2 trip
 *   set_variable: (i32 name, i32 name_size, i32 value, i32 value_size) -> i32   value: one wire value; 1 when set
 */
#ifndef PAPERBOAT_PLUGIN_H
#define PAPERBOAT_PLUGIN_H

#include <stddef.h>
#include <stdint.h>

#define PB_PLUGIN_ABI 1

#if defined(__wasm__)
#define PB_PLUGIN_API(name) __attribute__((export_name(#name)))
#else
#define PB_PLUGIN_API(name)
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Statuses. */
#define PB_PLUGIN_OK 0
#define PB_PLUGIN_E_ARGUMENT (-1) /* input that doesn't read: truncated, an unknown op, a template that isn't there */
#define PB_PLUGIN_E_NOT_FOUND (-3) /* no such handle */
#define PB_PLUGIN_E_FAILED (-4) /* the toolkit's code threw: pb_plugin_error() says why */
#define PB_PLUGIN_E_UNSUPPORTED \
  (-5) /* what ABI 1 can't carry: a Handle value, a station object, an op of another kind */

/* What pb_plugin_make made: the first byte of its result. */
#define PB_PLUGIN_BLOCK 0 /* a Block: the Values ops */
#define PB_PLUGIN_NUMERIC 1 /* a NumericBlock: the Values ops and the span ops */
#define PB_PLUGIN_STEP 2 /* a Step */

/* pb_plugin_call's ops: what goes in → what comes out (in the result). ctx is a Context (plugin_wire's context()). */
/* A Block's (and a NumericBlock's). */
#define PB_OP_STEP 1 /* ctx, values → values */
#define PB_OP_OUTPUTS 2 /* → values */
#define PB_OP_OUTPUTS_FOR 3 /* ctx, values → u8 has, [values] */
#define PB_OP_FEEDTHROUGH 4 /* → u8 */
#define PB_OP_STATELESS 5 /* → u8 */
#define PB_OP_SET_PARAM 6 /* text id, f64 → u8 */
#define PB_OP_STATES 7 /* → u32 */
#define PB_OP_STATE 8 /* → f64 list */
#define PB_OP_SET_STATE 9 /* f64 list → */
#define PB_OP_DERIVATIVES 10 /* ctx, values → f64 list */
#define PB_OP_INTEGRATED 11 /* → */
#define PB_OP_ZERO_CROSSINGS 12 /* ctx, values → f64 list */
#define PB_OP_NEXT_BREAKPOINT 13 /* f64 t → f64 */
#define PB_OP_LINEARIZE \
  14 /* values → u8 has, [text list inputs, text list outputs, u32 states, f64 lists A, B,
                                      C, D, u8 discrete, f64 sample_time] */
/* A NumericBlock's span forms: its ports by position, as set_ports names them. */
#define PB_OP_SET_PORTS 20 /* text list inputs, text list outputs → */
#define PB_OP_STEP_INTO 21 /* ctx, u64 wired, f64 list in, u32 outputs → f64 list out */
#define PB_OP_OUTPUTS_INTO 22 /* u32 outputs → f64 list */
#define PB_OP_OUTPUTS_FOR_INTO 23 /* ctx, u64 wired, f64 list in, u32 outputs → u8 has, f64 list out */
#define PB_OP_DERIVATIVES_INTO 24 /* ctx, f64 list in, u32 states → f64 list */
#define PB_OP_ZERO_CROSSING_COUNT 25 /* → u32 */
#define PB_OP_ZERO_CROSSINGS_INTO 26 /* ctx, f64 list in, u32 count → f64 list */
/* A Step's. */
#define PB_OP_ENTER 40 /* ctx, values → */
#define PB_OP_TICK 41 /* ctx, values → text (the step output to leave by, "" to stay) */
#define PB_OP_STEP_OUTPUTS 42 /* → values */
#define PB_OP_STEP_FLAGS 43 /* → u8: 1 may_start, 2 ends_run, 4 restarts, 8 shared */

/* The module. */
PB_PLUGIN_API(pb_plugin_abi) uint32_t pb_plugin_abi(void); /* PB_PLUGIN_ABI */
PB_PLUGIN_API(pb_plugin_alloc) void* pb_plugin_alloc(size_t size); /* null when out of memory */
PB_PLUGIN_API(pb_plugin_free) void pb_plugin_free(void* p);
PB_PLUGIN_API(pb_plugin_error) const char* pb_plugin_error(void); /* the last error's message, "" after a success */
PB_PLUGIN_API(pb_plugin_result) const uint8_t* pb_plugin_result(void);
PB_PLUGIN_API(pb_plugin_result_size) size_t pb_plugin_result_size(void);
/* Optional (a module from before it has none): the address of the result's place, {pointer, size} (two i32s in
   WebAssembly), kept current after every call. A host that finds it reads the result there, one call per op, instead
   of calling pb_plugin_result and pb_plugin_result_size. */
PB_PLUGIN_API(pb_plugin_result_slot) const void* pb_plugin_result_slot(void);

/* The templates the toolkit registers, as JSON: {"abi": 1, "templates": [plugin_wire's template_json, ...]}, in its
   registry's order. PB_PLUGIN_E_UNSUPPORTED when it registers what ABI 1 can't carry (a station object, an analysis,
   a connector), naming it. */
PB_PLUGIN_API(pb_plugin_catalog) int32_t pb_plugin_catalog(void);
/* An extendable template's check of a definition (Template::check): in: text template, text def (def_json),
   config. PB_PLUGIN_OK, or PB_PLUGIN_E_FAILED with the check's message. */
PB_PLUGIN_API(pb_plugin_check) int32_t pb_plugin_check(const uint8_t* in, size_t size);
/* An instance (Template::make or make_step, as its template has one): in: text template, values params, config. A
   handle; its result: u8 PB_PLUGIN_BLOCK, _NUMERIC or _STEP. */
PB_PLUGIN_API(pb_plugin_make) int32_t pb_plugin_make(const uint8_t* in, size_t size);
/* An op (PB_OP_*) on an instance. */
PB_PLUGIN_API(pb_plugin_call) int32_t pb_plugin_call(int32_t handle, int32_t op, const uint8_t* in, size_t size);
PB_PLUGIN_API(pb_plugin_drop) int32_t pb_plugin_drop(int32_t handle);

#if !defined(__wasm__) || defined(PB_PLUGIN_TEST_HOST)
/* A native build's imports (and a test's, PB_PLUGIN_TEST_HOST): what "paperboat_plugin" gives a module, as function
   pointers (a test host sets them; null ones do nothing). */
typedef struct pb_plugin_host {
  void* user;
  void (*log)(void* user, const char* level, size_t level_size, const char* text, size_t text_size);
  void (*progress)(void* user, double fraction);
  void (*metric)(void* user, const char* series, size_t series_size, int32_t has_x, double x, double y,
                 const char* unit, size_t unit_size);
  void (*monitor_state)(void* user, int32_t state, double value, const char* port, size_t port_size);
  int32_t (*set_variable)(void* user, const char* name, size_t name_size, const uint8_t* value, size_t value_size);
} pb_plugin_host;
void pb_plugin_set_host(const pb_plugin_host* host);
#endif

#ifdef __cplusplus
}
#endif

#endif
