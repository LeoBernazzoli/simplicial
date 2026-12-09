// An example's window can't be edited or saved, only run (paperboat#75): its banner's Copy puts it in a folder of
// yours, and a save is refused with Copy offered.
import type { useToasts } from "@paperboatlab/ui";
import { shell, tilde } from "@paperboatlab/ui/workspace";
import { toast } from "./docs.ts";
import { copyExample } from "./hubs.ts";
import { READ_ONLY } from "./locks.ts";
import type { MessageId, Values } from "./messages.ts";
import { useWorkflow } from "./state/page.tsx";

/** The example open in the window: its id and name, and the folder it was opened from (`to`), if the address says. */
type Opened = { id: string; name: string; to?: string };

/** `opened`: the window's example, if any; `wsName`: the workspace's name; `home`: the user's home (paths shown with
 *  ~); `notes`: the window's toasts; `failed`: say an error there. `copyTo(to)`: copy it into `to`; `copyExampleTo()`:
 *  into the folder it was opened from, else one picked as Open folder… picks it; `refuse()`: say a save is refused. */
export function useExampleCopy({
  opened,
  wsName,
  home,
  notes,
  failed,
}: {
  opened: Opened | null;
  wsName: string | undefined;
  home: string | undefined;
  notes: ReturnType<typeof useToasts>;
  failed: (id: MessageId, err: unknown, params?: Values) => void;
}) {
  const { setAsk } = useWorkflow();
  const copyTo = (to: string) =>
    void copyExample(opened!.id, to).then(
      (path) => notes.show(toast("simplicial.msg.example-copied", { path: tilde(path, home) })),
      (e) => failed("simplicial.msg.example-not-copied", e, { name: opened!.name }),
    );
  const copyExampleTo = async () => {
    if (opened!.to) return copyTo(opened!.to);
    const sh = shell();
    if (!sh) return setAsk("copy-to");
    const p = await sh.pickFolder("Copy the example to");
    if (p) copyTo(p);
  };
  /** A save in an example's window: refused, its Copy offered (the server refuses one too). */
  const refuse = () =>
    notes.show({
      ...toast("simplicial.msg.is-example", { name: opened?.name ?? wsName ?? "This", why: READ_ONLY }),
      ...(opened ? { actions: [{ label: "Copy it", primary: true, run: () => void copyExampleTo() }] } : {}),
    });
  return { copyTo, copyExampleTo, refuse };
}
