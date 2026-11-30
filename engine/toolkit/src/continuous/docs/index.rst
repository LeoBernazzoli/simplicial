Continuous
==========

The continuous blocks, as Simulink's Continuous library: ``integrator`` (an initial value, optional
``limit`` between ``lower`` and ``upper``, and a ``reset`` input whose rising edge puts it back to
its initial value), ``derivative`` (filtered, s / (tau s + 1)), ``transfer_fn``, ``zpk`` (zeros,
poles and gain), ``state_space``, ``pid`` and ``transport_delay``. They are built in and come with
every catalog.

On the run's solver (``auto``, the default) their states are the run's: it integrates them with the
station's Models in one solver and evaluates what they read at its minor steps, so the tolerances
decide their accuracy. A ``realize`` of ``tustin`` (the Derivative's default) makes a block discrete
instead, at the clock step. ``transport_delay`` takes its input at the clock step and interpolates
between those times, so a delay shorter than the clock step acts as one clock step.

They were the control toolkit's (0.2.0) under the same types and params, so a flow saved with those
blocks runs on these. A toolkit that still defines one of these types is skipped for that type, and
the station's log says so.

.. toctree::
   :maxdepth: 1

   blocks/index
