// What the Board shows for a monitor whose instrument kind nothing registered (Board.tsx's Fallback): a toolkit's web
// part that isn't loaded. Since 0.3.0 a C++ station runs from its module, its optional toolkits linked in from
// Paperboat's build image (paperboat#392), so their instruments are missing here (example 08's opencv `image`). A
// picture (an image's data URL) still shows as one, in the kit's Image face; any other value as its text. The shell
// names no toolkit: it reads the value, not the kind; the toolkit a monitor comes from is its block's palette group,
// which the station says (missingPart, paperboat#452).
import { isPicture } from "@paperboatlab/ui/plot";
import type { ToolkitStatus } from "../protocol.ts";

export type FallbackView = { picture: string } | { text: string };

export function fallbackView(latest: unknown): FallbackView {
  if (isPicture(latest)) return { picture: latest };
  return { text: latest === undefined ? "–" : typeof latest === "object" ? JSON.stringify(latest) : String(latest) };
}

/** The optional toolkit a monitor whose face isn't loaded comes from (its block's palette group, when that is one of
 *  the station's optional toolkits), and whether it is installed here: not installed, the Board offers Install (a
 *  station module links it from Paperboat's build image, paperboat#452); installed, its web part didn't load. */
export function missingPart(
  group: string | undefined,
  toolkits: readonly ToolkitStatus[],
): { toolkit: string; installed: boolean } | undefined {
  const t = group ? toolkits.find((k) => k.name === group && !k.builtin) : undefined;
  return t ? { toolkit: t.name, installed: t.installed } : undefined;
}
