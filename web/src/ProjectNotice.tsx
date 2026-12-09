// A question before the open flow is replaced (projectSession.ts's Notice: E1's Can't find, E5's Open it on its
// station, and the like), a dialog of its own.
import { Dialog, Icon, Key } from "@paperboatlab/ui";
import { HELP } from "./docs.ts";
import type { Notice } from "./projectSession.ts";

/** The notice and its answers: each closes it, then does what it says; Esc is the last answer (the safe one). */
export function ProjectNotice({ notice: n, onClose }: { notice: Notice; onClose: () => void }) {
  const choose = (run?: () => void) => {
    onClose();
    run?.();
  };
  return (
    <Dialog
      help={HELP["flow-station"]}
      title={n.title}
      wait
      wide={!!n.looked}
      onClose={() => choose(n.actions.at(-1)?.run)}
      actions={n.actions.map((a) => (
        <Key key={a.label} kind={a.primary ? "primary" : undefined} onClick={() => choose(a.run)}>
          {a.label}
        </Key>
      ))}
    >
      {n.text.map((t) => (
        <p key={t}>{t}</p>
      ))}
      {n.looked && (
        <ul className="looked">
          {n.looked.map(([w, what]) => (
            <li key={w}>
              <Icon name="error" />
              <code>{w}</code>
              <span>{what}</span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
