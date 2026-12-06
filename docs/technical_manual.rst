Technical Manual
================

The engine speaks ``paperboat/0`` to the page: JSON over WebSocket, plain HTTP on the same port.

.. note:: Not written yet: the protocol lifecycle (``hello``, ``catalog``, ``scene``, ``graph.load``,
   ``station.load``, ``variables.load``, ``graph.run``), scheduling and cycles, ``scene.patch``,
   run records and fault containment.

The run core and the host
-------------------------

The engine is two halves (`simplicial#255 <https://github.com/paperboatlab/simplicial/issues/255>`_). The
**run core** computes every number in a run. The **host** does everything that touches the computer.
The run core also builds for WebAssembly (``wasm32-wasip1``), so Simplicial and Julix can run a station's
numbers as one module with the same bits on every platform. The host always stays native.

.. list-table::
   :header-rows: 1
   :widths: 22 40 38

   * - CMake target
     - What
     - Builds for
   * - ``paperboat::run``
     - The station, the graph compiler, the cache, the run loop and its executors, analyses
     - Native and WebAssembly
   * - ``paperboat::toolkit``
     - The SDK's types, the descriptor, variables and expressions, the built-in blocks (Eigen, Boost.Math,
       pocketfft)
     - Native and WebAssembly
   * - ``paperboat::solvers``
     - The explicit solvers, and SUNDIALS CVODE and IDA (static, serial)
     - Native and WebAssembly
   * - ``paperboat::toolkit_host``
     - The toolkit and app installers, the platform layer (processes, users, signals), updates, the plugin
       loader
     - Native only
   * - ``paperboat::core``
     - The ``paperboat/0`` session and server, run records, hubs, the workspace, examples, processes, the
       station manager, remote stations; it links all of the above
     - Native only

A station links ``paperboat::core`` as before. The run core never includes a host header: the ctest
``run_core_reaches_no_host`` checks this, and so does the WebAssembly build itself.

Building the run core for WebAssembly
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

.. code-block:: sh

   scripts/build_wasm.sh    # engine/build/wasm: libpaperboat_run.a, libpaperboat_toolkit.a, libpaperboat_solvers.a

``scripts/wasm_toolchain.sh`` downloads the pinned toolchain once, wasi-sdk 34 and Wasmtime 48.0.11, and
checks each archive's sha256. The build then uses ``engine/CMakePresets.json``'s ``wasm`` preset, which
sets ``PAPERBOAT_CORE_ONLY``. A native build can set that option too, to build the run core alone.
WebAssembly builds compile C++ exceptions in the new encoding
(``-fwasm-exceptions -mllvm -wasm-use-legacy-eh=false``) with ``-ffp-contract=off``, so the compiler fuses
no multiply-add, and without threads or relaxed SIMD. Native builds keep their flags, so their results
don't change. Simplicial's numbers change once, when it runs stations as WebAssembly modules (W4 of
`paperboat#298 <https://github.com/paperboatlab/paperboat/issues/298>`_), and that release's notes will say
so. Optional toolkits stay native plugins until the station module links its toolkits in.

Samples as flat records
~~~~~~~~~~~~~~~~~~~~~~~

A run hands its monitors' samples out as flat records, never as JSON. A ``paperboat::core::Sample``
(``paperboat/core/sample.hpp``) holds:

- the node and the input the sample came in by;
- the time, or a run-once Graph's x or index;
- a number, a vector of doubles, or a readout's text;
- the port that names a vector's components and their units.

Samples go to a ``Records`` sink in order with the run's other messages. ``core::run`` takes the sink as its
last argument. Without one, as every native caller passes today, ``as_signal_messages`` writes each sample as
the ``signal`` message the protocol has always had, byte for byte, and a NaN as ``null``. ``signal_message``
is that writer, in its own file (``core/src/sample.cpp``). A station module can pass its own sink and hand the
records to its host through the station ABI (W2). The writer still links into the run core, because ``Run``
falls back to it when no sink is given, until W2 moves that default to the host. A sample's ``components``
points into the run's graph, so a sink reads it before it returns; W2's ABI copies the ids and units, or sends
them once per run. An ``Executor`` passes samples around
as ``Samples`` (``pass``, ``evaluate``, ``frame``, ``emit_samples``). The scene, its patches, logs and node
states are still JSON; W2 and the engine fast path (E1) move them.

The NaN rule
~~~~~~~~~~~~

WebAssembly fixes every bit of a result except one: a NaN's sign and payload may differ between CPUs.
The run core therefore never reads them, and with that rule a run gives the same bits on every machine
without Wasmtime's NaN canonicalisation, which is slow.

- Compare doubles with ``paperboat::toolkit::same_number`` (``paperboat/toolkit/number.hpp``). Any two NaNs
  are the same number, and everything else compares by its bits, so ``0`` and ``-0`` differ. The run cache
  uses it: a block whose input was a NaN and is a NaN again is reused.
- Print doubles with ``paperboat::toolkit::number_text(x, precision)``, printf's ``%g``, which prints any
  NaN as ``nan`` and never ``-nan``. Readouts, logs and error messages use it. Print integers with
  ``integer_text``, which takes integers only, so the compiler rejects a double where ``std::to_string``
  would print ``-nan``. Records and samples already write a NaN as ``null``.
- ``scripts/nan_lint.py`` (CI's *Protocol types current* job) reads the run core and flags ``signbit``,
  ``copysign``, ``std::bit_cast``, ``memcpy``, casts to a pointer, ``std::hash<double>``, printf of a double
  (with its format on any line of the call), ``std::to_string``, output streams (``cout``, ``cerr``,
  ``ostream``, ``stringstream``) and ``"-nan"``. A use that is fine carries ``// nan-ok: <why>`` on its
  line, any line of its call, or the line above, for example when the NaN is handled first or the value
  is a steady clock's duration.
- The rule covers our code. SUNDIALS (C, third-party) is linked into the module but not linted; as far as
  we know CVODE and IDA never branch on a NaN's sign, and W5's bit-for-bit runs on six platforms test it.

A run a step at a time
~~~~~~~~~~~~~~~~~~~~~~

A station module's host asks for each major step itself
(`simplicial#256 <https://github.com/paperboatlab/simplicial/issues/256>`_), so the clock executor's loop is a
step at a time:

- ``ClockSteps`` takes one major step per call (a pass, the station objects and the domain state advanced over
  it, a frame when one is due). The clock executor takes them all, so a native run is unchanged.
- ``SteppedRun`` is ``core::run``'s run taken a step at a time: the same messages and records in the same order,
  which ``run_steps_test.cpp`` checks for every solver, adaptive steps, events and failures. ``Run::start`` and
  ``Run::end`` are ``Run::go`` in parts.
- A stepped run runs as fast as it can (no real-time pacing, speed 0): its host keeps real time.
- Only a run on the clock is taken a step at a time. A Step flow, a run-once or a station's own executor fails
  at once and says why; those still run through ``core::run``.

A Model as a dynamical system
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

A station object that is a ``paperboat::Model`` (``paperboat/toolkit/model.hpp``) is a dynamical system:
dx/dt = f(t, x, u) is ``derivatives(t, x, in)``, and y = g(t, x, u) is ``outputs(t, x, in)``
(`simplicial#256 <https://github.com/paperboatlab/simplicial/issues/256>`_). The station ABI (W2) calls the two
directly, and a run calls them through the Model's linked block:

- **outputs(t, x, in)** gives the linked block's outputs. A run calls it at every pass, at the pass's time and
  state, and at the solver's minor steps when a continuous state reads them. It defaults to ``read()``, so a
  Model that only has ``read()`` runs as before.
- **feedthrough()** says that the outputs read the inputs (y depends on u). The linked block then gives its
  outputs after the blocks that feed it, with this pass's inputs, and a wire from its outputs back to its
  inputs is an algebraic loop, solved as any other. It defaults to false: the linked block gives its outputs
  before the pass, from the time and state alone, and ``outputs`` gets no inputs.
- **states()** names the states in the order of ``x()``, each with a unit. It defaults to ``x1``, ``x2`` … without
  units.
- **linear()** gives A, B, C and D exactly, as the toolkit's ``LinearModel``, for a Model that is linear (an
  Articula linear station). It defaults to none.

Articula's generator emits ``outputs`` and ``feedthrough`` for a Modelica model, with ``states`` from its
states and ``linear`` for a linear station
(`articula#178 <https://github.com/paperboatlab/articula/issues/178>`_).

The run core's tests
~~~~~~~~~~~~~~~~~~~~

``paperboat_core_tests`` holds the test files that need only the run core: solvers, blocks, steps, the
station, events, variables, connections, maths, vectors and lists. Natively, ctest runs them like every
other test. CI also builds them for WebAssembly and runs them under the pinned Wasmtime:

.. code-block:: sh

   PRESET=wasm-tests scripts/build_wasm.sh && scripts/test_wasm.sh

The ``wasm-tests`` preset makes Wasmtime the cross-compiling emulator, with exceptions on and the test data
folder mapped in at its own path. That run is deliberately outside ``scripts/test.sh``'s sandbox: the module
can reach nothing but the test data, while natively ``paperboat_core_tests`` runs in the sandbox with the rest.
``paperboat_tests`` keeps everything that needs the host (the session
and server, records, processes, installers, plugins, hubs), and those tests stay native. This build only
checks that the module passes the tests; it doesn't compare its bits with native ones. That proof belongs to
`simplicial#257 <https://github.com/paperboatlab/simplicial/issues/257>`_.
