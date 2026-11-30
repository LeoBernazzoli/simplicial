Discrete
========

The discrete blocks, as Simulink's Discrete library: ``unit_delay`` (z⁻¹: its input at its last hit,
any value), ``zoh`` (sample and hold), ``discrete_integrator`` (forward, backward or trapezoidal, with
limits and a reset), ``relay`` (a switch with hysteresis) and ``rate_transition`` (between rates: hold,
or one period late for a deterministic transfer). They are built in and come with every catalog.

``sample_time`` (s; 0: the clock step) and ``sample_offset`` give a block a rate of its own: it runs at
``sample_offset + k · sample_time`` only, its outputs held between, and every hit is a step of the run.
A Relay switches only at a major step, and its levels are zero crossings: on a solver, a step ends
where it switches.

``zoh``, ``discrete_integrator`` and ``relay`` were the control toolkit's (0.2.0), under the same types
and params, so a flow saved with those blocks runs on these; a toolkit that still defines one of these
types is skipped for that type, and the station's log says so.

.. toctree::
   :maxdepth: 1

   blocks/index
