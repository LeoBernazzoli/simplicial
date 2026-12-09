// The block library (the Flow's Add block key): every block the station offers as a card, under its toolkit, as the
// Launcher's Toolkits page lists them (the kit's ToolkitList, BlockCard): at the left the toolkits on their shelves (built
// in, this station's own, installed; a User toolkit later, simplicial#82; optional toolkits not installed, with how to
// install one), a search over names, descriptions, ports and params. A card says the block's name, kind, what it does
// and its ports. Click or Enter adds it to the Flow (as quick add does), or drag it onto the canvas (cardDrop.ts plans
// the drop). Arrows move between cards; Esc closes. Quick add (/) stays the fast way at the cursor. The Subsystems
// shelf has the .pss files packages installed (paperboat#259, #282), a card each under the package's name
// (mytools/tank): click or Enter places a copy of it.
import { Dialog, Icon, Key, Tag } from "@paperboatlab/ui";
import { BlockIcon, Glyph, captionValue } from "@paperboatlab/ui/canvas";
import {
  BlockCard,
  BlockSearch,
  BlockSection,
  ToolkitBlocks,
  ToolkitCard,
  ToolkitHead,
  ToolkitList,
  ToolkitRow,
  cardTowards,
} from "@paperboatlab/ui/toolkits";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { BlockDef, ParamValue, ToolkitStatus } from "../protocol.ts";
import { BLOCK_DRAG, dragging } from "./cardDrop.ts";
import { findBlocks, findSubsystems, groupOf, kindWord, libraryToolkits, type SubsystemCard } from "./librarySearch.ts";
import { HELP } from "../docs.ts";

const ports = (b: BlockDef) =>
  `${b.inputs.map((p) => p.id).join(", ") || "–"} → ${b.outputs.map((p) => p.id).join(", ") || "–"}`;

/** The block's plate as the canvas draws it: its icon, else its glyph; a card-only block, its kind's icon. */
function Plate({ def }: { def: BlockDef }) {
  const defaults = Object.fromEntries(def.params.map((p) => [p.id, p.default])) as Record<string, ParamValue>;
  const v = def.view;
  return v?.icon ? (
    <BlockIcon icon={v.icon} type={def.type} fill={(t) => captionValue(t, defaults)} />
  ) : v?.glyph ? (
    <Glyph name={captionValue(v.glyph, defaults)} />
  ) : (
    <Icon name={def.kind === "monitor" ? "a-board" : "a-flow"} />
  );
}

/** A card: a block, or a package's subsystem. */
type Item = BlockDef | SubsystemCard;
const isPss = (x: Item): x is SubsystemCard => "package" in x;
const sectionOf = (x: Item) => (isPss(x) ? x.package : groupOf(x));

export function BlockLibrary({
  blocks,
  toolkits,
  subsystems = [],
  used,
  onAdd,
  onPlace,
  onClose,
  onToolkits,
}: {
  /** The palette: the catalog's blocks, linked ones left out. */
  blocks: BlockDef[];
  toolkits: ToolkitStatus[];
  /** The Subsystems shelf: the .pss files packages installed. */
  subsystems?: SubsystemCard[];
  /** How many of each type the Flow has. */
  used: Record<string, number>;
  onAdd: (def: BlockDef) => void;
  /** A package's subsystem picked: placed as a copy. */
  onPlace?: (card: SubsystemCard) => void;
  onClose: () => void;
  /** Run › Toolkits…, from a toolkit not installed. */
  onToolkits?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState(""); // "" every toolkit; else one
  const [sel, setSel] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const shelves = useMemo(() => libraryToolkits(blocks, toolkits, subsystems), [blocks, toolkits, subsystems]);
  const found = useMemo(
    (): Item[] => [...findBlocks(blocks, query), ...findSubsystems(subsystems, query)],
    [blocks, subsystems, query],
  );
  const picked = shelves.find((t) => t.name === group);
  const missing = picked && !picked.installed ? picked : undefined;
  // Every toolkit with no search: a section each; one toolkit, its section; a search, one list, best matches first.
  const sections: [string | null, Item[]][] = missing
    ? []
    : picked
      ? [[picked.name, found.filter((b) => sectionOf(b) === picked.name)]]
      : query.trim()
        ? [[null, found]]
        : shelves.filter((t) => t.installed).map((t) => [t.name, found.filter((b) => sectionOf(b) === t.name)]);
  const flat = sections.flatMap(([, list]) => list);
  const at = Math.min(sel, flat.length - 1);
  useEffect(() => setSel(0), [query, group]);
  useEffect(() => {
    void grid.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]); // a browser may return a promise: no cleanup

  /** Up or down: the card in the nearest row that way, nearest across. */
  const vertical = (dir: "up" | "down") => {
    const boxes = [...(grid.current?.querySelectorAll<HTMLElement>("[data-i]") ?? [])].map((el) =>
      el.getBoundingClientRect(),
    );
    setSel(cardTowards(boxes, at, dir));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLButtonElement && e.key === "Enter") return; // a key takes its own Enter
    if (e.target instanceof Element && e.target.closest(".tk-list")) return; // the toolkit list takes its own keys
    const field = e.target instanceof HTMLInputElement ? e.target : null;
    const caret = field?.selectionStart ?? 0;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") vertical(e.key === "ArrowDown" ? "down" : "up");
    else if (e.key === "ArrowRight" && !(field && caret < field.value.length))
      setSel(Math.min(at + 1, flat.length - 1));
    else if (e.key === "ArrowLeft" && !(field && caret > 0)) setSel(Math.max(at - 1, 0));
    else if (e.key === "Enter" && flat[at]) pick(flat[at]);
    else return;
    e.preventDefault();
  };

  const pick = (x: Item) => (isPss(x) ? onPlace?.(x) : onAdd(x));
  const pssCard = (c: SubsystemCard, i: number) => (
    <BlockCard
      key={c.id}
      name={c.id}
      kind={c.pss.kind}
      description={c.note}
      ports={c.ports}
      portsTitle={`Inputs → outputs: ${c.ports}`}
      plate={<Icon name="a-flow" />}
      selected={i === at}
      data-i={i}
      title={`${c.id}: click to place a copy of it`}
      onMouseMove={() => i !== at && setSel(i)}
      onClick={() => pick(c)}
    />
  );
  const card = (b: Item, i: number) =>
    isPss(b) ? (
      pssCard(b, i)
    ) : (
      <BlockCard
        key={b.type}
        name={b.label}
        kind={kindWord(b)}
        description={b.description}
        ports={ports(b)}
        portsTitle={`Inputs → outputs: ${ports(b)}`}
        note={used[b.type] ? `${used[b.type]} on the Flow` : undefined}
        plate={<Plate def={b} />}
        selected={i === at}
        data-i={i}
        draggable
        title={`${b.label} (${b.type}): click to add, or drag onto the canvas`}
        onMouseMove={() => i !== at && setSel(i)}
        onClick={() => onAdd(b)}
        onDragStart={(e) => {
          dragging.current = b;
          e.dataTransfer.setData(BLOCK_DRAG, b.type);
          e.dataTransfer.effectAllowed = "copy";
          setTimeout(() => document.body.classList.add("lib-dragging")); // the library lets the pointer through to the canvas (after this event, or the drag is cancelled)
        }}
        onDragEnd={() => {
          const dropped = !dragging.current; // the canvas's drop takes it (cardDrop.ts)
          dragging.current = null;
          document.body.classList.remove("lib-dragging");
          if (dropped) onClose();
        }}
      />
    );

  let i = 0;
  return (
    <Dialog
      help={HELP["block-library"]}
      title="Block library"
      tags={[`${blocks.length} blocks`]}
      className="block-library"
      onClose={onClose}
    >
      <div className="lib-body" onKeyDown={onKey}>
        <nav className="lib-nav" aria-label="Toolkits">
          <ToolkitList
            dense
            toolkits={shelves}
            selected={group}
            onSelect={(t) => setGroup(t.name)}
            icon={(t) => (t.group === "Built in" ? "package" : undefined)}
            sub={(t) => (t.installed ? found.filter((b) => sectionOf(b) === t.name).length : (t.blocks?.length ?? ""))}
            end={() => null}
            before={
              <ToolkitRow
                dense
                toolkit={{ name: "All", installed: true }}
                icon="a-toolkits"
                sub={found.length}
                end={null}
                selected={group === ""}
                onSelect={() => setGroup("")}
              />
            }
          />
        </nav>
        <div className="lib-main">
          <BlockSearch
            autoFocus
            value={query}
            onChange={setQuery}
            count={flat.length}
            placeholder="Search names, descriptions, ports and params"
          />
          <div ref={grid} className="lib-cards" role="listbox" aria-label="Blocks">
            {missing ? (
              <div className="lib-absent">
                <ToolkitHead
                  flush
                  toolkit={missing}
                  tags={<Tag>not installed</Tag>}
                  actions={
                    onToolkits && (
                      <Key size="sm" icon="extensions" onClick={onToolkits}>
                        Toolkits…
                      </Key>
                    )
                  }
                />
                <ToolkitCard
                  title="About"
                  text={missing.description}
                  foot={
                    <span>
                      Install it in Toolkits…, or with paperboat toolkit install {missing.name}, then restart the
                      station.
                    </span>
                  }
                />
                {missing.blocks && (
                  <ToolkitCard title="Blocks" count={missing.blocks.length}>
                    <ToolkitBlocks blocks={missing.blocks} />
                  </ToolkitCard>
                )}
              </div>
            ) : flat.length === 0 ? (
              <p className="lib-empty">{query ? `Nothing matches “${query}”` : "This station offers no blocks here"}</p>
            ) : (
              sections.map(
                ([g, list]) =>
                  list.length > 0 && (
                    <BlockSection key={g ?? "found"} title={g ?? undefined} count={g ? list.length : undefined}>
                      {list.map((b) => card(b, i++))}
                    </BlockSection>
                  ),
              )
            )}
          </div>
          <div className="lib-foot">
            <span>
              <kbd className="kbd">↑↓←→</kbd>choose
            </span>
            <span>
              <kbd className="kbd">↵</kbd>add to the Flow
            </span>
            <span>or drag onto the canvas</span>
            <span>
              <kbd className="kbd">esc</kbd>close
            </span>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
