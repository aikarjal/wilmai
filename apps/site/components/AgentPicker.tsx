"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { AgentGuide, AgentId } from "../lib/agents";
import AgentSetup, { type SetupLabels } from "./AgentSetup";

export interface PickerLabels extends SetupLabels {
  picker: string;
  phoneNote: string;
  phoneShare: string;
  phoneCopied: string;
  help: string;
  helpLink: string;
  comingLater: string;
}

type Item = { id: AgentId; logo: string; guide: AgentGuide };

/**
 * Setup happens on a computer, so phones get a note with a way to send the
 * link (to the open guide) over: the share sheet, or the clipboard without one.
 */
function PhoneNote({ labels }: { labels: PickerLabels }) {
  const [copied, setCopied] = useState(false);

  const share = async () => {
    const url = window.location.href;
    if (navigator.share) {
      // Rejects when the parent closes the share sheet; nothing to do then.
      await navigator.share({ title: document.title, url }).catch(() => {});
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="phone-note">
      <p>{labels.phoneNote}</p>
      <button className="button secondary small" type="button" onClick={share} aria-live="polite">
        {copied ? labels.phoneCopied : labels.phoneShare}
      </button>
    </div>
  );
}

function guideFor(items: Item[], id: string) {
  return items.find((item) => item.id === id || item.guide.modes?.alternatives.some((mode) => mode.id === id));
}

/**
 * Assistant picker with every setup guide on the page. The URL hash names the
 * open guide (/fi#chatgpt), so links to one assistant's steps can be shared.
 */
export default function AgentPicker({ items, labels }: { items: Item[]; labels: PickerLabels }) {
  const [activeId, setActiveId] = useState<string>(items[0].id);
  const rootRef = useRef<HTMLDivElement>(null);
  const active = guideFor(items, activeId) ?? items[0];
  const modes = active.guide.modes;
  const selected = modes?.alternatives.find((mode) => mode.id === activeId) ?? active.guide;

  useEffect(() => {
    // Opens a guide and shows it with its section heading ("Choose your assistant").
    const open = (id: string) => {
      if (!guideFor(items, id)) return false;
      setActiveId(id);
      const target = rootRef.current?.closest("section") ?? rootRef.current;
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      return true;
    };
    open(window.location.hash.slice(1));
    const onHashChange = () => open(window.location.hash.slice(1));
    // Links to a guide elsewhere on the page (#claude, #openclaw). Handled here
    // because a link to the hash already in the address fires no hashchange.
    const onClick = (event: MouseEvent) => {
      const href = (event.target as Element | null)?.closest?.("a")?.getAttribute("href");
      if (!href?.startsWith("#") || !open(href.slice(1))) return;
      event.preventDefault();
      history.replaceState(null, "", href);
    };
    window.addEventListener("hashchange", onHashChange);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("click", onClick);
    };
  }, [items]);

  const choose = (id: string) => {
    setActiveId(id);
    history.replaceState(null, "", `#${id}`);
  };

  // Tabs pattern: arrow keys (and Home/End) move between assistants.
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const index = items.findIndex((item) => item.id === active.id);
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? (index + 1) % items.length
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? (index - 1 + items.length) % items.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : -1;
    if (next === -1) return;
    event.preventDefault();
    choose(items[next].id);
    document.getElementById(`tab-${items[next].id}`)?.focus();
  };

  const tile = (item: Item) => (
    <button
      key={item.id}
      type="button"
      role="tab"
      id={`tab-${item.id}`}
      aria-selected={item.id === active.id}
      aria-controls="picker-panel"
      tabIndex={item.id === active.id ? 0 : -1}
      className={`picker-tile ${item.id === active.id ? "active" : ""}`}
      onClick={() => choose(item.id)}
    >
      <span className="picker-name">
        {item.guide.name}
        <Image className="logo" src={item.logo} alt="" width={20} height={20} />
      </span>
      <span className="picker-tagline">{item.guide.tagline}</span>
    </button>
  );

  return (
    <div className="picker" ref={rootRef}>
      <PhoneNote labels={labels} />
      <div className="picker-tiles" role="tablist" aria-label={labels.picker} onKeyDown={onKeyDown}>
        {items.map(tile)}
      </div>
      <div className="picker-panel" id="picker-panel" role="tabpanel" aria-labelledby={`tab-${active.id}`}>
        <div className="picker-panel-head">
          <h3>
            {active.guide.name}
            <Image className="logo" src={active.logo} alt="" width={24} height={24} />
          </h3>
          {active.guide.status ? <span className="status-chip">{active.guide.status}</span> : null}
        </div>
        {modes && (
          <div className="setup-modes" role="group" aria-label={active.guide.name}>
            {[{ id: active.id, label: modes.defaultLabel }, ...modes.alternatives].map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={id === activeId} onClick={() => choose(id)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <AgentSetup key={activeId} guide={selected} labels={labels} />
        <p className="picker-help">
          {labels.help}{" "}
          <a href="https://github.com/aikarjal/wilmai/issues" target="_blank" rel="noreferrer">
            {labels.helpLink}
          </a>
        </p>
      </div>
      <p className="coming-later">{labels.comingLater}</p>
    </div>
  );
}
