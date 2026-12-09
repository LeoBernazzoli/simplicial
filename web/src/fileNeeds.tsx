// What the subsystem files on the canvas need and you haven't (paperboat#259, #282): the kit's NeedsNotice at the top of
// the bay, a row per toolkit from `paperboat package check`, each with the one install known to fit (needs.ts makes the
// rows). It replaces #237's toast. The kit's useNeeds holds the rows per file, runs the installs and keeps their work; a
// file checked again (opened again) shows it again, and hiding lasts until then.
import { NeedsNotice, useNeeds, type NeedRow } from "@paperboatlab/ui/packages";
import { useEffect } from "react";
import { HELP } from "./docs.ts";
import { checkNeeds, installPackage, openPackages } from "./hubs.ts";
import type { MessageId, Values } from "./messages.ts";
import { needRows, needsText, needsTitle, pssNeeds, refusedRows, refusedText } from "./needs.ts";
import type { BlockDef, SubsystemFile, ToolkitStatus } from "./protocol.ts";

/** A row of a .pss's NeedsNotice; `refused`: the CLI refused the whole check (#330), so the notice says it couldn't. */
type FileNeed = NeedRow & { refused?: boolean };

/** The notices, and `check(what, f)`: ask what the file `f` (named `what`) needs. `toolkits`, `blocks`: the station's;
 *  `restart`: restart the station (a toolkit loads when it starts); `log`, `showConsole`: a refusal's Details;
 *  `failed`: say an error as a toast. */
export function useFileNeeds({
  toolkits,
  blocks,
  restart,
  log,
  showConsole,
  failed,
}: {
  toolkits: ToolkitStatus[];
  blocks: BlockDef[];
  restart: () => void;
  log: (level: "error", text: string) => void;
  showConsole: () => void;
  failed: (id: MessageId, err: unknown, params?: Values) => void;
}) {
  const fileNeeds = useNeeds<FileNeed, SubsystemFile>({
    check: async (_what, f) => {
      const asked = pssNeeds(f);
      if (!asked.length) return null;
      const checks = await checkNeeds(asked);
      if (!checks) return null;
      // the CLI refused the list: every row says so, in its words (#330)
      if (!Array.isArray(checks)) return refusedRows(asked, checks.refused).map((r) => ({ ...r, refused: true }));
      return needRows(checks, f, toolkits, blocks);
    },
    // a toolkit loads when the station starts, so it restarts once, after the installs
    install: async (r, { line }) => {
      await installPackage(r.install!.package, r.install!.version, line);
      return `installed ${r.install!.version} · restarting the station…`;
    },
    after: () => restart(),
  });
  // the toolkits changed (an install here or anywhere, the station back after its restart): each notice checked again,
  // so a met row ticks and the line goes once all are; not while one of its installs is at work
  useEffect(() => fileNeeds.recheck(), [toolkits]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A refusal's Details: all the CLI said, in the Console. */
  const details = (r: NeedRow) => {
    for (const line of (r.work?.why ?? "").split("\n").filter(Boolean)) log("error", line);
    showConsole();
  };
  return {
    check: (what: string, f: SubsystemFile) => fileNeeds.ask(what, f),
    notices: fileNeeds.notices.map((n) => (
      <div key={n.key} style={{ display: "contents" }} data-help={HELP.needs}>
        <NeedsNotice
          title={needsTitle(n.key, n.rows)}
          text={n.rows.some((r) => r.refused) ? refusedText(n.rows) : needsText(n.rows)}
          needs={n.rows}
          onInstall={(r) => void fileNeeds.install(n.key, [r])}
          onInstallAll={(rs) => void fileNeeds.install(n.key, rs)}
          onFind={() => void openPackages().catch((e) => failed("simplicial.msg.launcher-not-opened", e))}
          onDetails={details}
          onHide={() => fileNeeds.hide(n.key)}
        />
      </div>
    )),
  };
}
