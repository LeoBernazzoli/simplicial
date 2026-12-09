# Valves

One output per valve named.

`valves` · rig

![The Valves block, as Simplicial draws it](valves-light.svg)

Its `form` param picks its form, and the ports with it: `signal`, `step`. Drawn in its first.

## Inputs

| Port | Type | Unit | Components |
| --- | --- | --- | --- |
| `u` | signal | — | — |

## Outputs

Its `names` param sets them; by default:

| Port | Type | Unit | Components |
| --- | --- | --- | --- |
| `a` | signal | — | — |
| `b` | signal | — | — |

## Parameters

| Param | Type | Default | Options or unit |
| --- | --- | --- | --- |
| `form` | enum | `"signal"` | `signal`, `step` |
| `names` | text | `"a b"` | — |
