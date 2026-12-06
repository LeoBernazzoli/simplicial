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
