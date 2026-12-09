// End to end: the run notch on the solver station and the scratchpad (moved out of solver.test.ts, which ran up to its
// file's time limit). It covers nothing and keeps the cards' height in every layout; Esc closes it, then stops a run; a
// failed run keeps its words in a narrow notch; Ctrl . reaches it with Run disabled; one Esc closes only the topmost
// layer; a morph lands with it in place; a narrow notch keeps what still fits.
// SIMPLICIAL_E2E_SHOTS=<folder> keeps a screenshot of each step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { missing, sleep, STATION } from "./harness.ts";
import { onStation, openNotch, sineOn, skip, timedRun } from "./solverStation.ts";

/**
 * Every visible control the open run notch covers (its painted shape too, not only its keys), or that covers one of
 * its own; and a strip under the cards, which the notch replaced (simplicial#204): "" when there is none.
 */
const OVERLAPS = `(() => {
  const notch = document.querySelector(".notch");
  const inNotch = (e) => !!notch?.contains(e);
  const hit = document.createElement("style");  // the shape takes no pointer; for this check its painted path does
  hit.textContent = ".notch svg path { pointer-events: visiblePainted !important; }";
  const sel = "button, input, select, a[href], [role=slider], [role=tab], [role=radio], [role=button], .key";
  const all = [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).pointerEvents !== "none"; });
  const points = (e) => { const r = e.getBoundingClientRect(); const i = Math.min(r.width, r.height) / 4;  // inside a round key too
    return [[r.x + r.width / 2, r.y + r.height / 2], [r.x + i, r.y + i], [r.right - i, r.y + i], [r.x + i, r.bottom - i], [r.right - i, r.bottom - i]]; };
  const name = (e) => (e.getAttribute("aria-label") || e.title || e.textContent.trim() || e.tagName).slice(0, 40);
  const bad = [];
  if (!notch) return "no run notch";
  if (!notch.hasAttribute("data-open")) return "the notch closed before the check";
  // a panel that scrolls keeps the notch's band at its end (the Board's grid): it is checked scrolled there. Decided
  // (simplicial#211): at its default scroll, the open notch may lie over its last row's foot while it is open, as a
  // popover would; it hides again, and the row scrolls clear of it
  for (const el of document.querySelectorAll(".pg .board-grid")) el.scrollTop = el.scrollHeight;
  // a control outside the notch that shows with the notch hidden, and is under it with it shown
  notch.style.visibility = "hidden";
  const shown = all.filter((e) => !inNotch(e) && points(e).some(([x, y]) => e.contains(document.elementFromPoint(x, y))));
  notch.style.visibility = "";
  document.head.append(hit);
  for (const e of shown) if (points(e).some(([x, y]) => inNotch(document.elementFromPoint(x, y)))) bad.push("under the notch: " + name(e));
  hit.remove();
  // the notch's own controls: each is what a click on it lands on, whole
  for (const e of all.filter(inNotch)) if (!points(e).every(([x, y]) => e.contains(document.elementFromPoint(x, y)))) bad.push("covered in the notch: " + name(e));
  // its content in its box, the box in its room, its fillets (8) clear of the bay's corners (a card's rounded foot)
  const bay = document.querySelector(".bay").getBoundingClientRect(), g = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gutter"));
  const content = notch.querySelector(".notch-content"), c = content.getBoundingClientRect(), room = notch.querySelector(".notch-full").getBoundingClientRect();
  if (content.scrollWidth > content.clientWidth + 1 || content.scrollHeight > content.clientHeight + 1) bad.push("the notch's content overflows it");
  if (c.left < room.left - 0.5 || c.right > room.right + 0.5) bad.push("the notch past its room");
  const corner = parseFloat(getComputedStyle(document.querySelector(".bay")).borderBottomLeftRadius);
  if (c.left - 8 < bay.left + corner - 0.5 || c.right + 8 > bay.right - corner + 0.5) bad.push("the notch into a card's rounded foot");
  // the cards in view reach the bay's foot, a gutter in: no strip of the dock's under them
  const feet = [...document.querySelectorAll(".pg > .panel")].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0 && r.bottom > bay.top && r.top < bay.bottom).map((r) => r.bottom);
  const gap = bay.bottom - 1 - g - Math.max(...feet);
  if (gap > 1.5) bad.push("a strip under the cards: " + Math.round(gap) + " px");
  return bad.join("; ");
})()`;

test(
  "the run notch covers nothing and the cards keep the bay's height, down to 960×600 at 75, 100 and 125 %, in every view",
  { skip, timeout: 420_000 },
  () =>
    onStation("replay-layout", async (page, shot) => {
      const { cmd, run, until, key } = page;
      await timedRun(page);
      await until("the replay keys", `document.querySelector('.notch-full [role=slider]')`);
      // a Paperboat window at interface scale s zooms itself: a viewport of its size / s CSS px, s device px each
      for (const [w, h, s] of [960, 1440].flatMap((w) =>
        [600, 900].flatMap((h) => [0.75, 1, 1.25].map((s) => [w, h, s])),
      )) {
        const at = `${w}×${h} at ${s * 100} %`;
        await cmd("Emulation.setDeviceMetricsOverride", {
          width: Math.round(w / s),
          height: Math.round(h / s),
          deviceScaleFactor: s,
          mobile: false,
        });
        for (const mode of ["navigator", "commander", "lookout"]) {
          await run(`document.querySelector('.modes [role="radio"][aria-checked="true"]').focus()`);
          for (let i = 0; i < 3 && (await run<string>(`document.querySelector(".win").dataset.mode`)) !== mode; i++)
            await key("ArrowRight", "ArrowRight", 39);
          await until(mode, `document.querySelector(".win").dataset.mode === "${mode}"`);
          // in Navigator each page in turn: the Flow (its canvas tools and minimap at the foot), then the Board
          for (const pg of mode === "navigator" ? ["flow", "board"] : [mode]) {
            if (pg === "flow") {
              await key("2", "Digit2", 50, 1);
              await until("the Flow", `!document.querySelector(".pg-flow").inert`);
            }
            if (pg === "board") {
              await key("3", "Digit3", 51, 1);
              await until(
                "the Board",
                `!document.querySelector(".pg-board").inert && document.querySelector(".pg-board .scope")`,
              );
            }
            await page.settled(); // the mode's or the page's slide
            await openNotch(page);
            await page.settled(); // it rises, then widens; a yielding minimap steps aside
            await shot(`layout-${w}x${h}-${s * 100}-${pg}`);
            assert.equal(await run<string>(OVERLAPS), "", `${at}, ${pg}`);
          }
        }
      }
      await cmd("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }),
);

const running = `document.querySelector(".run-state").dataset.status === "running"`;

test(
  "Esc closes the run notch while it is open, even only hovered, and stops a run only once it is closed",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-esc",
      async (page, shot) => {
        const { run, until, key, cmd } = page;
        await openNotch(page);
        await page.click(".notch-content .key", "Run");
        await until("running", running);
        await run(`document.activeElement?.blur()`);
        // the pointer on it (a run's start opened it): Esc closes it, and the run goes on
        const at = await run<[number, number]>(
          `(() => { const b = document.querySelector(".notch-content").getBoundingClientRect(); return [b.x + 12, b.y + b.height / 2]; })()`,
        );
        await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] });
        await until("open under the pointer", `document.querySelector(".notch[data-open]")`);
        await key("Escape", "Escape", 27);
        await until("closed", `!document.querySelector(".notch[data-open]")`);
        await sleep(300); // a stop the Esc sent would land in this time: none must
        assert.equal(await run<boolean>(running), true, "Esc on the open notch stopped the run");
        await shot("notch-esc-closed");
        // closed, the pointer away: Esc stops the run, as before
        await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 300 });
        await key("Escape", "Escape", 27);
        await until("the run stopped", `document.querySelector(".run-state").dataset.status === "cancelled"`);
      },
      {
        bin: STATION,
        flow: {
          ...sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]),
          run: { duration: 60, dt: 0.2, speed: 1 },
        },
      },
    ),
);

test(
  "a failed run keeps its words in a narrow notch: the fidelity and the keys' words drop first (960×600 at 125 %)",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-failed-narrow",
      async (page, shot) => {
        const { cmd, run, until } = page;
        // a Paperboat window at 125 % zooms itself: 960×600 is 768×480 CSS px, 1.25 device px each
        await cmd("Emulation.setDeviceMetricsOverride", {
          width: 768,
          height: 480,
          deviceScaleFactor: 1.25,
          mobile: false,
        });
        await openNotch(page);
        await page.click(".notch-content .key.primary", "Run");
        // the variable block names a variable the station has none of: it fails, and the run with it
        await until("the run failed", `document.querySelector(".notch-full .notch-error")`, 40000);
        await openNotch(page);
        await page.settled(); // it rises, then widens
        const measure = () =>
          run<{
            sw: number;
            cw: number;
            drop: string;
            whole: boolean;
            fits: boolean;
            width: number;
            ch16: number;
            text: string;
          }>(`(() => {
    const c = document.querySelector(".notch-content"), f = c.querySelector(".notch-error");
    const probe = document.createElement("span");
    probe.style.cssText = "position: absolute; visibility: hidden; width: 16ch";
    f.append(probe);
    const ch16 = probe.offsetWidth;
    probe.remove();
    return { sw: c.scrollWidth, cw: c.clientWidth, drop: c.dataset.drop ?? "", whole: f.scrollWidth <= f.clientWidth + 1, fits: c.scrollWidth <= c.clientWidth + 1, width: f.clientWidth, ch16, text: f.textContent };
  })()`);
        await shot("notch-failed-narrow");
        // a block with a long name failed: its failure keeps 16 characters while the fidelity drops, never cut to "pi…"
        const fit = await measure();
        assert.equal(fit.text, "pid_controller_outer_loop failed", "the notch names the failed block");
        assert.equal(fit.fits, true, `the content fits its room: ${JSON.stringify(fit)}`);
        assert.match(fit.drop, /fidelity/, `the fidelity drops before the failure gives way: ${JSON.stringify(fit)}`);
        assert.ok(fit.width >= fit.ch16 - 1, `the failure keeps 16 characters: ${JSON.stringify(fit)}`);
        await cmd("Emulation.setDeviceMetricsOverride", {
          width: 1440,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
      },
      {
        bin: STATION,
        flow: {
          flow: {
            nodes: [
              { id: "pid_controller_outer_loop", type: "variable", params: { name: "nope" }, pos: [0, 0] },
              { id: "scope", type: "scope", pos: [400, 0] },
            ],
            edges: [{ from: ["pid_controller_outer_loop", "y"], to: ["scope", "a"] }],
          },
          run: { duration: 4, dt: 0.2 },
        },
      },
    ),
);

test(
  "Ctrl . with Run disabled puts focus in the run notch (its first enabled control), and again gives it back",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-disabled",
      async (page) => {
        const { run, until, key } = page;
        await until("Run disabled", `document.querySelector(".notch-content .key.primary")?.disabled`);
        await key("2", "Digit2", 50, 1); // Alt 2: the Flow, its canvas tools
        await until("the Flow", `!document.querySelector(".pg-flow").inert`);
        await page.settled(); // the page's slide
        const tool = `document.querySelector(".pg-flow .canvas-tools button")`;
        await run(`${tool}.focus()`);
        await until("a canvas tool focused", `document.activeElement === ${tool}`);
        await key(".", "Period", 190, 2);
        await until(
          "open, focus in it",
          `document.querySelector(".notch[data-open]") && document.activeElement?.closest(".notch-content") && !document.activeElement.disabled`,
        );
        await sleep(3000); // past the idle time: focus in it holds it open
        assert.equal(await run<boolean>(`!!document.querySelector(".notch[data-open]")`), true);
        await key(".", "Period", 190, 2);
        await until("closed", `!document.querySelector(".notch[data-open]")`);
        assert.equal(await run<boolean>(`document.activeElement === ${tool}`), true, "focus back where it came from");
      },
      {
        bin: STATION,
        flow: {
          flow: {
            nodes: [
              { id: "x", type: "no-such-block", pos: [0, 0] },
              { id: "scope", type: "scope", pos: [400, 0] },
            ],
            edges: [],
          },
        },
      },
    ),
);

test(
  "one Esc closes only the topmost layer: Run settings over the open run notch first, then the notch",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-dialog",
      async (page) => {
        const { run, until, key } = page;
        await openNotch(page);
        await run(`document.querySelector(".notch-content .run-fidelity").click()`); // the fidelity opens Run settings
        await until("Run settings", `document.querySelector(".run-settings")`);
        await key("Escape", "Escape", 27);
        await until("Run settings closed", `!document.querySelector(".run-settings")`);
        assert.equal(
          await run<boolean>(`!!document.querySelector(".notch[data-open]")`),
          true,
          "the notch under it closed too",
        );
        await key("Escape", "Escape", 27);
        await until("then the notch", `!document.querySelector(".notch[data-open]")`);
      },
      { bin: STATION, flow: sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]) },
    ),
);

test(
  "a morph lands in the focus panel with the run notch hidden till it is done",
  { skip: missing, timeout: 180_000 },
  () =>
    onStation(
      "notch-morph",
      async (page) => {
        const { run, until, cmd } = page;
        const url = await run<string>(`location.href`);
        await cmd("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}morph=simplicial` });
        // the arriving card holds while the station starts, then shrinks into the focus panel: the notch is there, hidden
        await until(
          "the card and the notch",
          `document.querySelector("body > .morph") && document.querySelector(".notch")`,
          40000,
        );
        assert.equal(await run<string>(`getComputedStyle(document.querySelector(".notch")).visibility`), "hidden");
        await until("landed", `!document.querySelector("body > .morph")`, 30000);
        assert.equal(await run<string>(`getComputedStyle(document.querySelector(".notch")).visibility`), "visible");
      },
      { bin: STATION, flow: sineOn([], [{ from: ["sine", "y"], to: ["scope", "a"] }]) },
    ),
);

test(
  "a narrow run notch keeps whatever still fits: the line gives first, a part drops only when it must (#299)",
  { skip, timeout: 240_000 },
  () =>
    onStation("notch-keeps", async (page, shot) => {
      const { cmd, run, until, key } = page;
      await timedRun(page);
      await until("the replay keys", `document.querySelector('.notch-full [role=slider]')`);
      await key("2", "Digit2", 50, 1); // Alt 2: the Flow, where the canvas tools narrow the room
      await until("the Flow", `!document.querySelector(".pg-flow").inert`);
      await page.settled(); // its slide
      const shown = (sel: string) =>
        `(() => { const e = document.querySelector(".notch-content ${sel}"); return !!e && e.getClientRects().length > 0; })()`;
      // the release QA's widths (simplicial#299): what 0.1.8 showed there
      const speed = ".run-speed .select-wrap";
      for (const [w, want] of [
        [1030, [".run-word", ".run-time i", speed]],
        [1000, [".run-word", ".run-time i", speed]],
        [880, [".run-time", speed]],
      ] as const) {
        await cmd("Emulation.setDeviceMetricsOverride", { width: w, height: 700, deviceScaleFactor: 1, mobile: false });
        await page.settled(); // the page lays itself out again
        await openNotch(page);
        await page.settled(); // it rises, then widens
        await shot(`notch-keeps-${w}`);
        const at =
          `${w}×700, ` +
          (await run<string>(
            `(() => { const c = document.querySelector(".notch-content"); return "dropped \\"" + (c.dataset.drop ?? "") + "\\", " + c.scrollWidth + " px in " + c.parentElement.clientWidth; })()`,
          ));
        for (const sel of want) assert.ok(await run<boolean>(shown(sel)), `${at}: ${sel} fits, and shows`);
        // what shows, shows whole: nothing scrolls out of the room
        assert.ok(
          await run<boolean>(
            `(() => { const c = document.querySelector(".notch-content"); return c.scrollWidth <= c.clientWidth + 1; })()`,
          ),
          `${at}: the content fits`,
        );
        // and as few parts went as let it fit: with the last one back, it doesn't
        assert.ok(
          await run<boolean>(`(() => {
      const c = document.querySelector(".notch-content"), d = (c.dataset.drop ?? "").split(" ").filter(Boolean);
      if (!d.length) return true;
      const was = c.dataset.drop;
      c.dataset.drop = d.slice(0, -1).join(" ");
      const over = c.scrollWidth > c.clientWidth + 1;
      c.dataset.drop = was;
      return over;
    })()`),
          `${at}: no part dropped that fits`,
        );
      }
      await cmd("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }),
);
