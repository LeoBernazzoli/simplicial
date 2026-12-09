// What Run › Toolkits says of a toolkit (Toolkits.tsx), apart from the kit's panel, so it is tested without a page.
import type { ToolkitStatus } from "./protocol.ts";

/** A registry row's facts. `asked`: the toolkit the Board's Install… was pressed for, a face that isn't there; since
 *  0.3.0 a C++ station's module links its toolkits from Paperboat's build image, whose build places their faces
 *  (paperboat#452), so the row says that first and what Install does, a compile on this computer (QA B1). */
export function registryFacts(
  t: Pick<ToolkitStatus, "name" | "installed" | "required">,
  asked: string | undefined,
): string[] | undefined {
  if (t.installed) return undefined;
  if (asked === t.name)
    return [
      "Its face comes with the station's module, built in Paperboat's build image",
      "Placed since the page opened? Load again on the Board",
      "Install compiles it on this computer (CMake and a C++ compiler), for its blocks and face here",
    ];
  return t.required ? ["missing: this station needs it"] : undefined;
}

/** The engine toolkits install beside: this Simplicial's (the page's own version), which `toolkit install` builds
 *  against, not the station's hello.version, which for a module is the build image's SDK (QA B1: "0.2.0"). */
export const toolkitsEngine = (page: string, station: string | undefined) => page || station;
