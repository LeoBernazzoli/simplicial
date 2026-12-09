// The window while it waits for its station: the kit's Splash with what the station's start says (splash.ts), and
// under it what can be done: Install the toolkits the start failed for, or open the flow without a station.
import { Key, Splash } from "@paperboatlab/ui";
import type { MessageId, Values } from "./messages.ts";
import { splashWords, words } from "./splash.ts";
import type { useStationStart } from "./stationStart.ts";

/** `ready`: the station said hello; `onReady`: the splash has handed over; `onLog`: its log in the Console; `start`: its
 *  start, polled; `retrying`: the first try found none; `url`: its address; `retry`: start it again (a window that
 *  started it); `without`: open the flow without a station (a window opened on one); `failed`: say an error. */
export function StationSplash({
  ready,
  onReady,
  onLog,
  start,
  retrying,
  url,
  retry,
  without,
  failed,
}: {
  ready: boolean;
  onReady: () => void;
  onLog: () => void;
  start: ReturnType<typeof useStationStart>;
  retrying: boolean;
  url: string;
  retry?: () => void;
  without?: () => void;
  failed: (id: MessageId, err: unknown, params?: Values) => void;
}) {
  const { failed: startFailed, installing, needs } = start;
  return (
    <>
      <Splash
        app="simplicial"
        ready={ready}
        onReady={onReady}
        onLog={onLog}
        failed={!!startFailed && !installing}
        onRetry={retry && !needs ? retry : undefined}
        {...splashWords({
          installing,
          stage: start.stage,
          failed: startFailed,
          retrying,
          url,
        })}
      />
      {needs && !installing && (
        <div className="splash-more">
          <Key
            kind="primary"
            onClick={() =>
              start.installNeeds((e) => failed("simplicial.msg.toolkits-not-installed", e, { toolkits: words(needs) }))
            }
          >
            Install {words(needs)}
          </Key>
        </div>
      )}
      {startFailed && !needs && without && (
        <div className="splash-more">
          <Key kind="quiet" onClick={without}>
            Open without a station
          </Key>
        </div>
      )}
    </>
  );
}
