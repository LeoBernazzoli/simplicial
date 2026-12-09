// Run › Run settings… (legacy's Solver settings, #196): how the next run goes, on the kit's Dialog with Settings' rows:
// its length, speed and clock step, the solver every block and station object whose own is auto integrates with, and
// that solver's options. A change applies as made, to the next run (speed: to this one too, as the run notch's); the
// flow keeps only what differs from the station's defaults (runSettings.ts), in its file.
import { Dialog, formatNumber, Key, NumberField, Select, SettingRow, SettingsSection } from "@paperboatlab/ui";
import type { RunSettings } from "./protocol.ts";
import {
  changed,
  ENGINE,
  OPTION,
  READS,
  settingHint as hint,
  SOLVERS,
  solverOf,
  solversOf,
  type SolverOption,
} from "./runSettings.ts";
import { HELP } from "./docs.ts";

/** A run's pacing, times real time: 0 is as fast as it can (the default: then replay it on the timeline), 1 real time. */
export const SPEEDS = [0, 0.1, 0.5, 1, 2, 10];
/** A row's hint, and the station's value when the flow's differs. */

export function RunSettingsDialog({
  defaults,
  value,
  onChange,
  onClose,
  name,
  integrated,
}: {
  /** The station's (hello.run). */
  defaults: RunSettings;
  /** The flow's own: what differs from `defaults`. */
  value: RunSettings;
  onChange: (v: RunSettings) => void;
  onClose: () => void;
  /** The station's name, beside the title. */
  name?: string;
  /** How the last run's solver took part (run.finished.integrated): none disables the solver's rows, and says why. */
  integrated?: "none" | "clock" | "solver";
}) {
  const set = (change: RunSettings) => onChange(changed({ ...value, ...change }, defaults));
  const solver = solverOf(value, defaults);
  const clock = defaults.mode !== "once";
  const duration = value.duration ?? defaults.duration ?? 10,
    speed = value.speed ?? defaults.speed ?? 0,
    dt = value.dt ?? defaults.dt ?? ENGINE.dt;
  const refine = value.refine ?? defaults.refine ?? 1,
    outputStep = value.output_step ?? defaults.output_step ?? 0;
  const opt = (k: SolverOption) => value.solver_options?.[k] ?? defaults.solver_options?.[k] ?? ENGINE[k];
  const setOpt = (k: SolverOption, v: number) => set({ solver_options: { ...value.solver_options, [k]: v } });
  const own = Object.keys(value).length > 0;
  const unused = clock && integrated === "none";
  // an adaptive solver held to the clock (discrete blocks): a max step above the clock step changes nothing
  const held = integrated === "clock" && READS[solver].includes("max_step");
  return (
    <Dialog
      help={HELP["run-settings"]}
      title="Run settings"
      tags={[name]}
      className="run-settings"
      wide
      onClose={onClose}
      actions={
        <>
          <span title={own ? "Back to the station's defaults" : "Nothing differs from the station's"}>
            <Key kind="quiet" disabled={!own} onClick={() => onChange({})}>
              Reset to the station's
            </Key>
          </span>
          <span className="grow" />
          <Key onClick={onClose}>Close</Key>
        </>
      }
    >
      <p className="settings-note">For the next run; the flow keeps what differs from its station in its file.</p>
      {clock && (
        <SettingsSection title="Time">
          <SettingRow label="Length" hint={hint("0 runs until cancelled", value.duration, defaults.duration, " s")}>
            <NumberField
              className="well"
              aria-label="Run length, s"
              value={duration}
              valid={(v) => v >= 0}
              onChange={(v) => set({ duration: v })}
            />
            <small className="unit">s</small>
          </SettingRow>
          <SettingRow
            label="Speed"
            hint={hint(
              "max: as fast as it can, then replay it on the timeline; or paced, times real time. During a run it changes the run at once. A flow with a Key, a Switch, a Speaker or a tunable variable, or one run until cancelled, runs live, in real time",
              value.speed,
              defaults.speed ?? 0,
              "×",
            )}
          >
            <Select
              label="Speed"
              value={speed}
              onChange={(speed) => set({ speed })}
              options={SPEEDS.map((x) => ({ value: x, label: x === 0 ? "max" : x === 1 ? "1× (real time)" : `${x}×` }))}
            />
            <small className="unit" />
          </SettingRow>
          <SettingRow
            label="Clock step"
            hint={hint("How often blocks run and monitors sample", value.dt, defaults.dt ?? ENGINE.dt, " s")}
          >
            <NumberField
              className="well"
              aria-label="Clock step, s"
              value={dt}
              valid={(v) => v > 0}
              onChange={(v) => set({ dt: v })}
            />
            <small className="unit">s</small>
          </SettingRow>
        </SettingsSection>
      )}
      {clock && (
        <SettingsSection title="Output">
          <SettingRow
            label="Refine"
            hint={hint(
              "How finely Scopes and Graphs draw: this many points per solver step, the continuous signals evaluated inside it (1: at the steps only)",
              value.refine,
              defaults.refine ?? 1,
            )}
          >
            <NumberField
              className="well"
              aria-label="Refine"
              value={refine}
              valid={(v) => Number.isInteger(v) && v >= 1 && v <= 1000}
              disabled={outputStep > 0}
              onChange={(v) => set({ refine: v })}
            />
            <small className="unit" />
          </SettingRow>
          <SettingRow
            label="Output step"
            hint={hint(
              "Scopes and Graphs draw at its multiples only, the continuous signals evaluated there; 0: at the solver's steps",
              value.output_step,
              defaults.output_step ?? 0,
              " s",
            )}
          >
            <NumberField
              className="well"
              aria-label="Output step, s"
              value={outputStep}
              valid={(v) => v >= 0}
              onChange={(v) => set({ output_step: v })}
            />
            <small className="unit">s</small>
          </SettingRow>
        </SettingsSection>
      )}
      <SettingsSection title="Solver">
        {unused && (
          <p className="settings-note solver-unused">
            The last run had nothing for the solver to integrate: no station object is a Model and nothing in the flow
            is continuous (a Sine, a block that integrates), so every block ran once per clock step. The solver and its
            options change nothing here; the clock step does. Add a source of time (a Sine, a Ramp) or a block that
            integrates (an Integrator, a PID, a transfer function) and run again.
          </p>
        )}
        <SettingRow label="Solver" hint={SOLVERS.find(([s]) => s === solver)?.[2]}>
          <Select
            label="Solver"
            value={solver}
            disabled={unused}
            onChange={(solver) => set({ solver })}
            options={solversOf(defaults).map((s) => ({ value: s, label: SOLVERS.find(([x]) => x === s)![1] }))}
          />
          <small className="unit" />
        </SettingRow>
        {READS[solver].map((k) => {
          const o = OPTION[k];
          const why =
            k === "max_step" && held
              ? `. The last run's steps stopped at every clock step (${formatNumber(dt)} s: discrete blocks, or a Step flow, hold it to the clock), so only a max step below that changes it`
              : "";
          return (
            <SettingRow
              key={k}
              label={o.label}
              hint={hint(
                `${o.hint}${o.zero ? `; 0: ${o.zero}` : ""}${why}`,
                value.solver_options?.[k],
                defaults.solver_options?.[k] ?? ENGINE[k],
                o.unit ? ` ${o.unit}` : "",
              )}
            >
              <NumberField
                className="well"
                aria-label={o.label}
                value={opt(k)}
                valid={o.valid}
                disabled={unused}
                onChange={(v) => setOpt(k, v)}
              />
              <small className="unit">{o.unit}</small>
            </SettingRow>
          );
        })}
        {READS[solver].length === 0 && (
          <p className="settings-note">{SOLVERS.find(([s]) => s === solver)![1]} has no options of its own.</p>
        )}
      </SettingsSection>
    </Dialog>
  );
}
