// The Usage section: each running agent's plan limits, session tokens or credits, and what it did today. Folds to one line of numbers.
import type { ReactNode } from 'react';
import type { UsageView } from '../../src/sidebar/viewState';
import { shortCount } from '../../src/util/format';
import { post, useClock, type UiState } from './host';
import { AgentLogo, FoldHeading, Icon, Since, Until } from './ui';

type Update = (change: (ui: UiState) => UiState) => void;

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const amount = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
/** What a window's short label stands for, said in its tooltip. */
const WINDOW_NAME: Record<string, string> = { '5h': '5-hour', '7d': 'Weekly (7-day)', mo: 'Monthly' };
const windowName = (label: string) => WINDOW_NAME[label] ?? label;

function Meter({ w }: { w: UsageView['windows'][number] }) {
  const pct = Math.round(w.usedPercent);
  // The reset time can pass between two updates: from then on it says "reset", not "in 0m", and the numbers dim.
  const passed = useClock((now) => !!w.resetsAt && w.resetsAt <= now);
  const reset = w.reset || passed;
  let when: ReactNode = <span className="reset" />;
  if (reset) {
    when = (
      <span className="reset" title="This window has reset since the agent last reported its usage">
        reset
      </span>
    );
  } else if (w.resetsAt) {
    when = (
      <span className="reset" title={`Resets at ${new Date(w.resetsAt).toLocaleString()}`}>
        in <Until t={w.resetsAt} />
      </span>
    );
  }
  let meterCls = `meter lvl-${w.level}`;
  let meterTitle = `${windowName(w.label)} window: ${pct}% used`;
  if (reset) {
    meterCls += ' past';
    meterTitle += ' before it reset';
  }
  return (
    <div className={meterCls} title={meterTitle}>
      <span className="ml">{w.label}</span>
      <span className="bar" role="progressbar" aria-label={`${windowName(w.label)} window used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)}>
        <span className="fill" style={{ transform: `scaleX(${Math.min(100, pct) / 100})` }} />
      </span>
      <span className="pct">{pct}%</span>
      {when}
    </div>
  );
}

function UsageRow({ u }: { u: UsageView }) {
  let fresh: ReactNode = null;
  if (u.live) {
    fresh = <span title="Fetched from the provider just now">live</span>;
  } else if (u.windows.length && u.asOf) {
    fresh = (
      <span title="When the agent last reported these numbers">
        as of <Since t={u.asOf} /> ago
      </span>
    );
  }
  let block: ReactNode = null;
  if (u.block) {
    const b = u.block;
    const tip = `Tokens Claude Code used ${clock(b.startsAt)}–${clock(b.endsAt)} on this machine (input + output + cache writes). Cache reads: ${shortCount(b.cacheRead)}.`;
    if (b.exact) {
      block = (
        <div className="ustat" title={tip}>
          This session: <b>{shortCount(b.tokens)}</b> tokens
        </div>
      );
    } else {
      block = (
        <div className="ustat" title={`${tip} The window is estimated from your first message; turn on plan limits for the exact one.`}>
          5-hour block (est.): <b>{shortCount(b.tokens)}</b> tokens · ends {clock(b.endsAt)}
        </div>
      );
    }
  }
  let credits: ReactNode = null;
  const c = u.credits;
  if (c) {
    let allowance = '';
    let tip = 'Kiro CLI credits used on this machine';
    if (c.limit) {
      allowance = ` / ${amount(c.limit)}`;
      tip += ' (your allowance comes from the herdr.kiroMonthlyCredits setting)';
    }
    credits = (
      <>
        <div className="ustat" title={tip}>
          <b>{amount(c.month)}</b>
          {allowance} credits this month · {amount(c.today)}&nbsp;today
        </div>
        {!c.limit && (
          <button className="link-btn" title="Kiro doesn't share your plan's allowance with other tools; enter it once to see a bar" onClick={() => post('setKiroCredits')}>
            <Icon name="edit" />
            Set Monthly Credits…
          </button>
        )}
      </>
    );
  }
  let today: ReactNode = null;
  if (u.todayLines) {
    let tip = `What ${u.name} did today on this machine, since midnight: tokens (input, output, cache writes and cache reads), and the share of input read from the prompt cache.`;
    if ((u.kind ?? u.id) === 'claude') {
      tip += " The cost is Claude Code's own tally at API prices: what today's use would cost paid per token, without a plan. On a plan it's a measure of use, not a bill. Lines of code are the ones it added and removed.";
    }
    today = (
      <>
        {u.todayLines.map((line) => (
          <div className="ustat" title={tip} key={line}>
            {line}
          </div>
        ))}
      </>
    );
  }
  let codexCredits: ReactNode = null;
  if (u.creditsText) {
    codexCredits = (
      <div className="ustat" title="Codex credits on your account, used once a plan window runs out">
        {u.creditsText}
      </div>
    );
  }
  return (
    <div className="usage-row">
      <div className="avatar logo small" aria-hidden="true">
        <AgentLogo kind={u.kind ?? u.id} fallback={u.name} />
      </div>
      <div className="main">
        <div className="line1">
          <span className="name">{u.name}</span>
          <span className="umeta">
            {u.planName}
            {u.planName && fresh && ' · '}
            {fresh}
          </span>
        </div>
        {u.windows.map((w) => (
          <Meter key={w.label} w={w} />
        ))}
        {block}
        {today}
        {credits}
        {codexCredits}
        {!u.windows.length && !block && !credits && !today && <div className="ustat">No usage recorded yet</div>}
        {u.canSetUpLimits && (
          <button className="link-btn" title="Claude Code shares plan limits only with a status line; set one up" onClick={() => post('setupClaudeUsage', { account: u.account ?? '' })}>
            <Icon name="graph" />
            Set Up Plan Limits…
          </button>
        )}
      </div>
    </div>
  );
}

export function UsageSection({ usage, ui, update }: { usage: UsageView[]; ui: UiState; update: Update }) {
  if (!usage.length) {
    return null;
  }
  const open = ui.usageOpen ?? true;
  return (
    <>
      <FoldHeading className="section-label usage-label" level={2} open={open} onToggle={() => update((u) => ({ ...u, usageOpen: !open }))}>
        Usage
        {!open && (
          <span className="usums">
            {usage.map((u) => (
              <span key={u.id} className={`usum lvl-${u.summary.level}`} title={u.name}>
                <AgentLogo kind={u.kind ?? u.id} fallback={u.name} />
                {u.summary.text}
              </span>
            ))}
          </span>
        )}
      </FoldHeading>
      {open && (
        <div className="usage">
          {usage.map((u) => (
            <UsageRow key={u.id} u={u} />
          ))}
        </div>
      )}
    </>
  );
}
