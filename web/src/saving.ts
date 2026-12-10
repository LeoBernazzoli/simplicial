// What Save and Save as… write (the one file workflow, App.tsx does the asking and writing): the name a new file gets,
// a download's flow, the station header written beside a station, and E8's word when the flow is saved apart from it.
// Pure, so it is tested.
import { stem, type Place, type Root } from "./hubs.ts";
import { relPath } from "./project.ts";
import type { StationFlow, StationRef } from "./protocol.ts";
import { refOf } from "./stationLink.ts";

/** The name Save as… offers: the open file's, else the station's, else "flow"; with .psf. */
export const saveName = (file: { path: string } | null, engine: string) =>
  `${file ? stem(file.path) : engine || "flow"}.psf`;

/** A flow as a download: no hub or folder for its links to stay in, so their insides go as copies. */
export const downloadable = (psf: StationFlow): StationFlow => ({
  ...psf,
  flow: { ...psf.flow, groups: psf.flow.groups?.map(({ source: _s, ...g }) => g) },
});

/** The header a flow written at `path` gets: the station found in that hub or folder (`place`), with its path from
 *  there; else the station by name, as the file had it (`ref` without its path). */
export const writtenRef = (ref: StationRef, place: Place | null, path: string): StationRef => {
  const { path: _path, ...rest } = ref;
  return place ? refOf(place, relPath(path, place.path)) : rest;
};

/** E8: the hub or folder the window's station is in (`home.at`), when the flow is written in another (`root`) and
 *  none there was found for it (`place`). */
export const apartFrom = (home: { at?: Root } | null, place: Place | null, root: Root): Root | undefined =>
  !place && home?.at && JSON.stringify(home.at) !== JSON.stringify(root) ? home.at : undefined;
