// Help › About Simplicial: the kit's About with this build, the station it works on, and what Simplicial ships beyond
// the kit.
import { About, HelpScope, type Credit } from "@paperboatlab/ui";
import { HELP } from "./docs.ts";

/** What Simplicial ships beyond the kit: the engine's libraries (engine/CMakeLists.txt; licences from their own files). */
const CREDITS: Credit[] = [
  ["nlohmann/json", "the station's JSON", "MIT", "https://github.com/nlohmann/json"],
  ["toml++", "the station's TOML files", "MIT", "https://github.com/marzer/tomlplusplus"],
  ["IXWebSocket", "the station's socket", "BSD-3-Clause", "https://github.com/machinezone/IXWebSocket"],
  ["SUNDIALS (CVODE, IDA)", "the implicit solvers", "BSD-3-Clause", "https://github.com/LLNL/sundials"],
  ["Boost.Math", "special functions and distributions", "BSL-1.0", "https://github.com/boostorg/math"],
  ["Eigen", "matrix blocks", "MPL-2.0", "https://eigen.tuxfamily.org"],
  ["pocketfft", "the FFT", "BSD-3-Clause", "https://github.com/mreineck/pocketfft"],
];

/** `engine`: the station's name ("" with none); `version`: its engine's. */
export function AboutWindow({
  engine,
  version,
  onClose,
}: {
  engine: string;
  version: string | undefined;
  onClose: () => void;
}) {
  return (
    <HelpScope id={HELP.about}>
      <About
        app="simplicial"
        role="Visual flow, station and block-diagram simulation"
        version={__VERSION__}
        info={[
          engine ? `engine ${version ?? "?"} · protocol paperboat/0 · station ${engine}` : "no station",
          __COMMIT__ && `commit ${__COMMIT__}`,
        ]
          .filter(Boolean)
          .join(" · ")}
        repo="paperboatlab/simplicial"
        credits={CREDITS}
        onClose={onClose}
      />
    </HelpScope>
  );
}
