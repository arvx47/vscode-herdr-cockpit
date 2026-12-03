// Small pieces every part of the sidebar uses: icons, buttons, foldable headings, relative times, agent logos.
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { ago, left } from '../../src/util/format';
import { useClock } from './host';

declare global {
  interface Window {
    /** Agent logos keyed by Herdr agent name (media/agent-icons.js, generated). */
    HERDR_AGENT_ICONS?: Record<string, string>;
  }
}

/** "1 space", "3 spaces". */
export function plural(k: number, one: string): string {
  if (k === 1) {
    return `${k} ${one}`;
  }
  return `${k} ${one}s`;
}

export function Icon({ name, spin }: { name: string; spin?: boolean }) {
  let cls = `codicon codicon-${name}`;
  if (spin) {
    cls += ' spin';
  }
  return <span className={cls} aria-hidden="true" />;
}

/** `label`: what a screen reader says, when the tooltip alone wouldn't say which item it acts on (default: `title`). */
export function IconButton(props: { icon: string; title: string; label?: string; className?: string; onClick: () => void; expanded?: boolean }) {
  const click = (e: MouseEvent) => {
    e.stopPropagation();
    props.onClick();
  };
  return (
    <button className={`icon-btn ${props.className ?? ''}`} title={props.title} aria-label={props.label ?? props.title} aria-expanded={props.expanded} onClick={click}>
      <Icon name={props.icon} />
    </button>
  );
}

/**
 * Props that make an element act as a button for the mouse and keyboard (Enter, Space), and a stop for the
 * arrow-key navigation (data-nav).
 */
export function pressable(onPress: () => void, extra: { expanded?: boolean; onKey?: (e: KeyboardEvent) => void } = {}) {
  return {
    role: 'button',
    tabIndex: 0,
    'data-nav': '',
    'aria-expanded': extra.expanded,
    onClick: (e: MouseEvent) => {
      e.stopPropagation();
      onPress();
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget) {
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onPress();
      } else if (extra.onKey) {
        extra.onKey(e);
      }
    },
  };
}

/** A heading that folds what's under it: chevron, label, and whatever else goes on its line. */
/** `level`: also a heading at that level for screen readers (a heading holding the fold button, as accordions do). */
export function FoldHeading(props: { className: string; open: boolean; onToggle: () => void; title?: string; level?: number; children: ReactNode }) {
  let chev = 'chev';
  if (!props.open) {
    chev += ' closed';
  }
  const button = (
    <div className={props.className} title={props.title} {...pressable(props.onToggle, { expanded: props.open })}>
      <span className={chev}>
        <Icon name="chevron-down" />
      </span>
      {props.children}
    </div>
  );
  if (!props.level) {
    return button;
  }
  return (
    <div role="heading" aria-level={props.level}>
      {button}
    </div>
  );
}

/**
 * "12s", "4m", "1h 20m": time since `t`, kept current. `coarse` (status pills) says "<1m" under a minute, so a pill's
 * text doesn't change every second.
 */
export function Since({ t, coarse }: { t: number; coarse?: boolean }) {
  const text = useClock((now) => {
    if (coarse && now - t < 60_000) {
      return '<1m';
    }
    return ago(now - t);
  });
  return <span className="t">{text}</span>;
}

/** Time left until `t`, kept current. */
export function Until({ t }: { t: number }) {
  const text = useClock((now) => left(t - now));
  return <span className="t">{text}</span>;
}

/** The agent's logo, or its first letter when there's none ("claude-code" and "claude" share one). */
export function AgentLogo({ kind, fallback }: { kind?: string; fallback: string }) {
  const logos = window.HERDR_AGENT_ICONS ?? {};
  const k = (kind ?? '').toLowerCase();
  const svg = logos[k] || logos[k.split(/[^a-z0-9]/)[0]];
  if (k && svg) {
    // Generated from @lobehub/icons-static-svg by scripts/gen-agent-icons.mjs: trusted markup.
    return <span className="logo-svg" dangerouslySetInnerHTML={{ __html: svg }} />;
  }
  return <>{fallback.charAt(0).toUpperCase()}</>;
}

/** The right-click menu's context for VS Code (webview/context menus in package.json). */
export function menuContext(o: object): string {
  return JSON.stringify({ ...o, preventDefaultContextMenuItems: true });
}
