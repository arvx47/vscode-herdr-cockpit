// The sidebar: status counters, Needs you, Spaces, then Usage at the bottom. Draws the ViewState that
// src/sidebar/panel.ts posts (built by src/sidebar/viewState.ts, where the decisions live and are tested).
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ViewState } from '../../src/sidebar/viewState';
import { shareEqual } from '../../src/util/share';
import { post, ready, useUiState } from './host';
import { AgentRow } from './Rows';
import { SpacesSection } from './Spaces';
import { Banner, Disconnected, Versions } from './Status';
import { Icon, plural } from './ui';
import { UsageSection } from './Usage';

const COUNTED = ['blocked', 'done', 'working', 'idle'] as const;
const STATUS_ICON: Record<string, string> = { blocked: 'warning', done: 'pass-filled', working: 'sync', idle: 'circle-filled' };

const JUMPS: Record<string, string> = {
  blocked: 'Jump to the next blocked agent. Jump to Agent Needing Attention (Command Palette) goes through blocked, then done ones',
  done: 'Jump to the next done agent. Jump to Agent Needing Attention (Command Palette) goes through blocked, then done ones',
  working: 'Jump to the next working agent',
};

/**
 * Agents by status across every space; blocked, done and working jump to the next agent in that state. The words go
 * when the sidebar is narrow (panel.css), leaving the icon and number, so the counters stay on one line.
 */
function Counters({ state }: { state: ViewState }) {
  const top = useTopHeight();
  const t = state.totals;
  const shown = COUNTED.filter((s) => t[s]);
  if (!shown.length) {
    return (
      <div className="top" ref={top}>
        <div className="stats">
          <span className="stat quiet">
            {plural(state.spaces.length, 'space')} · {plural(t.agents, 'agent')}
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="top" ref={top}>
      <div className="stats">
        {shown.map((s) => {
          const inner = (
            <>
              {/* Still, not spinning: the bar sits on top in every window, and motion there pulls the eye when nothing needs you. */}
              <Icon name={STATUS_ICON[s]} />
              <span className="n">{t[s]}</span>
              <span className="w"> {s}</span>
            </>
          );
          if (JUMPS[s]) {
            return (
              <button
                key={s}
                className={`stat st-${s}`}
                title={JUMPS[s]}
                aria-label={`${t[s]} ${s}: jump to the next ${s} agent`}
                onClick={() => post('attention', { status: s })}
              >
                {inner}
                <Icon name="chevron-right" />
              </button>
            );
          }
          return (
            <span key={s} className={`stat st-${s}`} title={`${t[s]} ${s}`} role="img" aria-label={`${t[s]} ${s}`}>
              {inner}
            </span>
          );
        })}
      </div>
      <Waiting state={state} />
    </div>
  );
}

/**
 * Keeps `--top-h` (panel.css scroll-padding-top) at the counters bar's height, so a row brought into view stops below
 * it even when the Waiting line makes the bar taller.
 */
function useTopHeight() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const set = () => document.documentElement.style.setProperty('--top-h', `${Math.ceil(el.getBoundingClientRect().height) + 4}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return ref;
}

/**
 * With nothing in Needs you (it's off, or the blocked agents are another window's), one line under the counters names
 * the first blocked agent and its question, so it's seen without scrolling to its card, then how many more are blocked
 * or done. Every window's, like the counters: Needs you keeps to this window because the others show theirs, but a
 * blocked agent elsewhere still waits on you. Clicking it opens that agent.
 */
function Waiting({ state }: { state: ViewState }) {
  if (state.attention.length) {
    return null;
  }
  const all = state.spaces.flatMap((sp) => sp.agents);
  const blocked = all.filter((a) => a.status === 'blocked');
  const done = all.filter((a) => a.status === 'done').length;
  const first = blocked[0];
  if (!first) {
    return null;
  }
  let text = `${first.name} in ${first.spaceLabel} is waiting`;
  if (first.question) {
    text += `: ${first.question}`;
  }
  // The others, said once at the end: more blocked ones, and done ones (finished, waiting for you to look).
  const others: string[] = [];
  if (blocked.length > 1) {
    others.push(`+${blocked.length - 1} blocked`);
  }
  if (done) {
    others.push(`${done} done`);
  }
  const more = others.join(' · ');
  return (
    <button className="waiting st-blocked" title={text} onClick={() => post('attach', { spaceId: first.spaceId, paneId: first.id })}>
      <Icon name="warning" />
      <span className="t">{text}</span>
      {more && <span className="more">{more}</span>}
    </button>
  );
}

/** Says an agent now waits on you, for screen readers (the list itself changes silently). */
function useAnnouncement(state: ViewState | undefined): string {
  const seen = useRef(new Map<string, string | undefined>());
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!state?.connected) {
      return;
    }
    const lines: string[] = [];
    const first = seen.current.size === 0;
    const next = new Map<string, string | undefined>();
    for (const sp of state.spaces) {
      for (const a of sp.agents) {
        next.set(a.id, a.status);
        const before = seen.current.get(a.id);
        if (!first && before !== a.status && (a.status === 'blocked' || a.status === 'done')) {
          lines.push(`${a.name} in ${sp.label} is ${a.status}`);
        }
      }
    }
    seen.current = next;
    if (lines.length) {
      setMessage(lines.join('. '));
    }
  }, [state]);
  return message;
}

/** Up and Down move between rows, headings and buttons that take part (data-nav), skipping hidden ones. */
function onArrows(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') {
    return;
  }
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-nav]')].filter((n) => n.offsetParent);
  const i = all.indexOf((e.target as HTMLElement).closest('[data-nav]') as HTMLElement);
  let step = -1;
  if (e.key === 'ArrowDown') {
    step = 1;
  }
  const next = all[Math.max(0, Math.min(all.length - 1, i + step))];
  if (next) {
    e.preventDefault();
    next.focus();
  }
}

export function App() {
  const [state, setState] = useState<ViewState>();
  const [ui, update] = useUiState();
  const announcement = useAnnouncement(state);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'state') {
        // Unchanged parts keep their objects, so the memoized cards and rows that show them skip the redraw.
        setState((prev) => shareEqual(prev, e.data.state as ViewState));
      }
    };
    window.addEventListener('message', onMessage);
    ready();
    return () => window.removeEventListener('message', onMessage);
  }, []);
  if (!state) {
    // Until the extension sends its first state (a moment after the view opens).
    return (
      <div className="splash">
        <div className="big">
          <Icon name="sync" spin />
        </div>
        <h2>Connecting to Herdr…</h2>
      </div>
    );
  }
  const live = (
    <div className="sr-only" aria-live="polite">
      {announcement}
    </div>
  );
  if (!state.connected) {
    return (
      <>
        <Disconnected state={state} />
        <Versions state={state} />
        {live}
      </>
    );
  }
  let body = 'body';
  if (state.connection.kind === 'reconnecting') {
    body += ' stale';
  }
  return (
    <div onKeyDown={onArrows}>
      <Counters state={state} />
      <Banner state={state} />
      <div className={body}>
        {state.attention.length > 0 && (
          <>
            <div className="section-label" role="heading" aria-level={2}>
              Needs you <span className="count">{state.attention.length}</span>
            </div>
            <div className="attention">
              {state.attention.map((a) => (
                <AgentRow key={a.id} p={a} attention expanded onExpand={() => undefined} />
              ))}
            </div>
          </>
        )}
        <SpacesSection state={state} ui={ui} update={update} />
        <UsageSection usage={state.usage} ui={ui} update={update} />
      </div>
      <Versions state={state} />
      {live}
    </div>
  );
}
