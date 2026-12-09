// E4's review (a file's changes that don't fit the station it opens on), a dialog of its own.
import { Dialog, Key, Segmented } from "@paperboatlab/ui";
import { useState } from "react";
import { HELP } from "./docs.ts";
import type { Misfit } from "./project.ts";

/** E4's review: each change that doesn't fit the station, kept (in the file, unused) or removed. */
export function Review({
  misfits,
  station,
  file,
  onApply,
  onClose,
}: {
  misfits: Misfit[];
  station: string;
  file: string;
  onApply: (keep: Misfit[]) => void;
  onClose: () => void;
}) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  const n = misfits.length;
  return (
    <Dialog
      help={HELP.review}
      title={`${n} ${n === 1 ? "change doesn't" : "changes don't"} fit ${station}`}
      onClose={onClose}
      actions={
        <>
          <span className="grow" />
          <Key kind="primary" onClick={() => onApply(misfits.filter((m) => !gone.has(m.key)))}>
            Apply
          </Key>
          <Key onClick={onClose}>Cancel</Key>
        </>
      }
    >
      <p>
        These changes in {file} have no place in {station}: a kept one stays in the file, unused, until a version has it
        again.
      </p>
      <div>
        {misfits.map((m) => (
          <div key={m.key} className="fit">
            <code>{m.key}</code>
            <small>{m.why}</small>
            <Segmented
              size="sm"
              label={`${m.key}: keep or remove`}
              value={gone.has(m.key) ? "remove" : "keep"}
              onChange={(v) =>
                setGone((g) => {
                  const x = new Set(g);
                  if (v === "remove") x.add(m.key);
                  else x.delete(m.key);
                  return x;
                })
              }
              options={[
                { value: "keep", label: "Keep" },
                { value: "remove", label: "Remove" },
              ]}
            />
          </div>
        ))}
      </div>
    </Dialog>
  );
}
