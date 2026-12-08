// What the Board shows for a monitor whose instrument kind nothing registered (Board.tsx's Fallback): a toolkit's web
// part that isn't loaded. Since 0.3.0 a C++ station runs from its module, its optional toolkits linked in from
// Paperboat's build image (paperboat#392), so their instruments are missing here (example 08's opencv `image`). A
// picture (an image's data URL) still shows as one, in the kit's Image face; any other value as its text. The shell
// names no toolkit: it reads the value, not the kind.
import { isPicture } from "@paperboatlab/ui/plot";

export type FallbackView = { picture: string } | { text: string };

export function fallbackView(latest: unknown): FallbackView {
  if (isPicture(latest)) return { picture: latest };
  return { text: latest === undefined ? "–" : typeof latest === "object" ? JSON.stringify(latest) : String(latest) };
}
