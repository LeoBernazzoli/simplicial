# Pump

Moves water at a rate, in litres a second.

`pump` · rig · no feedthrough: a feedback loop may pass through it · element by element: vectors in, vectors out

![The Pump block, as Simplicial draws it](pump-light.svg)

The pump never runs faster than its `max`; `pulse` runs it in bursts.

## Inputs

| Port | Type | Unit | Components |
| --- | --- | --- | --- |
| `rate` | signal | L/s | — |
| `on` | signal | — | — |

## Outputs

| Port | Type | Unit | Components |
| --- | --- | --- | --- |
| `flow` | signal | L/s | — |

## Parameters

| Param | Type | Default | Options or unit |
| --- | --- | --- | --- |
| `max` | number | `2.5` | L/s |
| `mode` | enum | `"smooth"` | `smooth`, `pulse` |
