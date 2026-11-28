// Each agent or shell pane becomes a terminal tab made by the driver (paneTab.ts): with Herdr, one the extension
// draws itself from Herdr's stream (builtinTerminal.ts: drag to select and copy like the Herdr TUI, wheel to scroll
// Herdr's scrollback).
// Closing the tab only detaches; the process keeps running.
import * as vscode from 'vscode';
import type { Pane } from '../state/model';
import { sleep } from '../util/format';
import type { PaneTab, PtyOptions, TabFactory } from '../drivers/paneTab';
import { matchTabs, nextMove } from './tabMatch';


interface Entry {
  term: vscode.Terminal;
  spaceId: string;
  /** The stream can end (Herdr stopped, pane closed) while the tab stays open with a note. */
  pty?: PaneTab;
  /** Editor group the tab was opened in. */
  column?: vscode.ViewColumn;
  /** The name we gave the tab (or accepted from a rename). */
  name?: string;
  /** terminal.name when last polled: renames only show up there (VS Code has no rename event). */
  seen?: string;
  /** What its icon shows (iconKind). */
  icon?: string;
  /**
   * Opened with an agent's icon for an agent still starting in it: the shell it is meanwhile doesn't count, for
   * STARTING_MS at most (an agent that never started leaves a shell, whose icon it then gets).
   */
  starting?: boolean;
  /** When it opened while `starting`. */
  startingAt?: number;
}

/** How a tab opens: see attach(). */
interface AttachOptions {
  preserveFocus?: boolean;
  startingAs?: string;
  polite?: boolean;
  column?: vscode.ViewColumn;
  /**
   * Exactly here, whatever herdr.terminalLocation says: an editor group (`column`) or the panel (no column), and for
   * the panel whether to show it (reicon puts a tab back where it was).
   */
  place?: { column?: vscode.ViewColumn; reveal: boolean };
}

/** How long a tab opened for a starting agent waits for it before its icon follows the pane again. */
const STARTING_MS = 30_000;

/**
 * A tab hidden this long stops receiving its pane's screen (PaneTab.pause): every frame of every open tab was drawn
 * even behind other tabs. Long enough that flipping between tabs doesn't reconnect them.
 */
const HIDDEN_PAUSE_MS = 30_000;

/** What a pane's tab icon shows: its agent's logo, or a shell. */
function iconKind(pane: Pane, startingAs?: string): string {
  // As the tab's look picks its icon (extension.ts): the agent running, else the one being started.
  if (pane.isAgent) {
    return pane.agentKind ?? 'agent';
  }
  return startingAs ?? 'shell';
}

/** The tab still shows the pane: open, and its stream hasn't ended. */
const live = (e: Entry) => e.term.exitStatus === undefined && !e.pty?.ended;

/** herdr.terminalLocation */
export type TerminalLocationSetting = 'editor' | 'editorSplit' | 'panel';

/** How a pane's terminal tab looks: same name as its row in the sidebar, agent logo as the icon. */
export interface TerminalLook {
  name: string;
  iconPath: vscode.TerminalOptions['iconPath'];
}

export class AttachTerminals implements vscode.Disposable {
  private byPane = new Map<string, Entry>();
  private sub: vscode.Disposable;
  /** The editor group Herdr tabs were last opened in, to keep them together across switches. */
  private lastColumn?: vscode.ViewColumn;
  /** Runs only while there are tabs (see syncNamePoll). */
  private namePoll?: NodeJS.Timeout;
  /** When each tab was first seen hidden (shownPanes()), to pause it after HIDDEN_PAUSE_MS. */
  private hiddenSince = new Map<string, number>();
  /** Tabs known to show one of our panes (see learnTabs): the tab API doesn't say which terminal a tab is. */
  private tabPane = new WeakMap<vscode.Tab, string>();
  private tabSubs: vscode.Disposable[];
  /** The window is closing: its tabs are going away with it, not because you closed them. */
  shuttingDown = false;

  constructor(
    private location: () => TerminalLocationSetting,
    /** startingAs: agent kind being started in a pane that is still a plain shell. */
    private look: (pane: Pane, startingAs?: string) => TerminalLook,
    /** Called whenever the set of attached panes changes. */
    private onChange: () => void,
    /** The driver's tabs. */
    private makeTab: TabFactory,
    /**
     * You closed a live tab yourself (its X, Kill Terminal): exit reason User. Tabs we dispose (space switch,
     * pane gone) report Extension, and a closing window Shutdown, so those only ever detach.
     */
    private onUserClose: (paneId: string) => void = () => {},
    /** You renamed a tab (its Rename... menu): VS Code updates terminal.name but fires no event, so poll. */
    private onUserRename: (paneId: string, name: string) => void = () => {},
  ) {
    this.sub = vscode.window.onDidCloseTerminal((t) => {
      for (const [k, e] of this.byPane)
        if (e.term === t) {
          if (t.exitStatus?.reason === vscode.TerminalExitReason.Shutdown) {
            this.shuttingDown = true;
          }
          const wasLive = !e.pty?.ended;
          this.byPane.delete(k);
          this.changed();
          if (wasLive && t.exitStatus?.reason === vscode.TerminalExitReason.User) this.onUserClose(k);
        }
    });
    this.tabSubs = [
      vscode.window.onDidChangeActiveTerminal(() => this.learnTabs()),
      vscode.window.tabGroups.onDidChangeTabs((e) => this.learnTabs(e.opened)),
      // A tab shown again resumes at once (the 1s poll would lag); one hidden starts its HIDDEN_PAUSE_MS.
      vscode.window.onDidChangeActiveTerminal(() => this.pauseHidden()),
      vscode.window.tabGroups.onDidChangeTabs(() => this.pauseHidden()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.pauseHidden()),
    ];
  }

  /**
   * Tie tabs to panes when it's certain: the active tab while its terminal is the active one, or a tab that just
   * opened when it's the only new tab with that name and only one of our terminals has it, not yet tied.
   */
  private learnTabs(opened: readonly vscode.Tab[] = []) {
    const term = vscode.window.activeTerminal;
    const active = vscode.window.tabGroups.activeTabGroup.activeTab;
    const paneId = this.paneIdOf(term);
    if (paneId && active?.input instanceof vscode.TabInputTerminal && active.label === term?.name) {
      this.tabPane.set(active, paneId);
    }
    const terminalTabs = opened.filter((t) => t.input instanceof vscode.TabInputTerminal);
    if (!terminalTabs.length) {
      return;
    }
    const tied = new Set<string>();
    for (const g of vscode.window.tabGroups.all) {
      for (const t of g.tabs) {
        const id = this.tabPane.get(t);
        if (id) {
          tied.add(id);
        }
      }
    }
    for (const tab of terminalTabs) {
      if (this.tabPane.has(tab) || terminalTabs.filter((t) => t.label === tab.label).length > 1) {
        continue;
      }
      const candidates = [...this.byPane].filter(([id, e]) => live(e) && e.term.name === tab.label && !tied.has(id));
      if (candidates.length === 1) {
        this.tabPane.set(tab, candidates[0][0]);
        tied.add(candidates[0][0]);
      }
    }
  }

  private paneIdOf(term: vscode.Terminal | undefined): string | undefined {
    for (const [paneId, e] of this.byPane) {
      if (e.term === term) {
        return paneId;
      }
    }
    return undefined;
  }

  /** The driver's tab for a pane: the pane id, or how to create the pane once the tab opens. */
  newPty(target: string | (() => Promise<string>), opts?: PtyOptions): PaneTab {
    return this.makeTab(target, opts ?? {}, () => this.onChange());
  }

  /** Take control back of tabs that show their pane read-only (another client has it); all of them by default. */
  takeBack(paneIds?: readonly string[]) {
    for (const [paneId, e] of this.byPane) if (!paneIds || paneIds.includes(paneId)) e.pty?.takeBack();
  }

  /** The tab's name, e.g. for a notification. */
  nameOf(paneId: string): string | undefined {
    return this.byPane.get(paneId)?.name;
  }

  /** Terminals of this window that this run of the extension didn't open (or adopt). */
  untracked(): vscode.Terminal[] {
    const mine = new Set([...this.byPane.values()].map((e) => e.term));
    return vscode.window.terminals.filter((t) => !mine.has(t));
  }

  /** The live built-in tab behind a terminal, if it's one of ours. */
  ptyOf(term: vscode.Terminal | undefined): PaneTab | undefined {
    for (const e of this.byPane.values()) if (e.term === term && live(e)) return e.pty;
  }

  /** The pane (and space) a tab shows, if it's one of ours. */
  paneOf(term: vscode.Terminal | undefined): { paneId: string; spaceId: string } | undefined {
    for (const [paneId, e] of this.byPane) if (e.term === term && live(e)) return { paneId, spaceId: e.spaceId };
  }

  /** The set of tabs changed: poll their names only while there are some, and tell the extension. */
  private changed() {
    this.syncNamePoll();
    this.onChange();
  }

  private syncNamePoll() {
    if (this.byPane.size && !this.namePoll) {
      this.namePoll = setInterval(() => this.pollNames(), 1000);
    } else if (!this.byPane.size && this.namePoll) {
      clearInterval(this.namePoll);
      this.namePoll = undefined;
    }
  }

  /**
   * A changed terminal.name we didn't set is a rename by you. Our own renames (setName) arrive in
   * terminal.name a moment later and match `name`, so they're not echoed back.
   */
  private pollNames() {
    this.pauseHidden();
    for (const [paneId, e] of this.byPane) {
      if (!live(e)) continue;
      const cur = e.term.name;
      if (cur === e.seen) continue;
      e.seen = cur;
      if (cur === e.name) continue;
      e.name = cur;
      this.onUserRename(paneId, cur);
    }
  }

  /**
   * The panes whose tab shows: an editor group's active tab (every group of the grid shows), and the active terminal
   * (the last one you were in, even behind a file). A panel tab behind another one is hidden; whether the panel itself
   * is open isn't known.
   */
  private shownPanes(): Set<string> {
    const shown = new Set<string>();
    const placed = this.placedTabs();
    for (const t of placed) {
      if (t.tab.isActive) {
        shown.add(t.paneId);
      }
    }
    // The terminal you're in shows, wherever it is: matching editor tabs to panes is by name, so after a reload
    // it can tie the tab you type into to another pane.
    const active = vscode.window.activeTerminal;
    for (const [paneId, e] of this.byPane) {
      if (e.term === active) {
        shown.add(paneId);
      }
    }
    return shown;
  }

  /** Pause tabs hidden for HIDDEN_PAUSE_MS, resume the ones that show. */
  private pauseHidden() {
    const now = Date.now();
    const shown = this.shownPanes();
    for (const id of this.hiddenSince.keys()) {
      if (!this.byPane.has(id)) {
        this.hiddenSince.delete(id);
      }
    }
    for (const [paneId, e] of this.byPane) {
      const pty = e.pty;
      if (!live(e) || !pty?.pause) {
        continue;
      }
      if (shown.has(paneId)) {
        this.hiddenSince.delete(paneId);
        pty.resume?.();
        continue;
      }
      // Typing counts as showing: it resumes a paused tab, which must not be paused again a second later.
      const since = Math.max(this.hiddenSince.get(paneId) ?? now, pty.inputAt ?? 0);
      this.hiddenSince.set(paneId, since);
      if (now - since >= HIDDEN_PAUSE_MS) {
        pty.pause();
      }
    }
  }

  /** A live tab is open for this pane (one whose stream ended, e.g. Herdr stopped, doesn't count). */
  has(paneId: string) {
    const e = this.byPane.get(paneId);
    return !!e && live(e);
  }

  /** Live tabs. */
  count(): number {
    return [...this.byPane.values()].filter(live).length;
  }

  /** Spaces that have tabs open (live or not), e.g. to reopen them after Herdr restarts. */
  spaces(): string[] {
    return [...new Set([...this.byPane.values()].map((e) => e.spaceId))];
  }

  /**
   * Panes with a tab open (live or not), e.g. to reopen them with the window: editor-area tabs in the order they
   * sit in the tab bar (so drags count), then the rest (panel tabs, tabs not drawn yet) in the order they opened.
   */
  panes(): { paneId: string; spaceId: string }[] {
    const placed = this.placedTabs().map((t) => t.paneId);
    const rest = [...this.byPane.keys()].filter((id) => !placed.includes(id));
    return [...placed, ...rest].map((paneId) => ({ paneId, spaceId: this.byPane.get(paneId)!.spaceId }));
  }

  /** Our editor-area tabs as the tab bar shows them, group by group (see tabMatch.ts for how tabs are matched). */
  private placedTabs() {
    const tabs = vscode.window.tabGroups.all.flatMap((group) =>
      group.tabs
        .map((tab, index) => ({ tab, label: tab.label, column: group.viewColumn, index }))
        .filter((t) => t.tab.input instanceof vscode.TabInputTerminal),
    );
    const panes = [...this.byPane].filter(([, e]) => live(e)).map(([paneId, e]) => ({ paneId, name: e.term.name }));
    return matchTabs(tabs, panes, (tab) => this.tabPane.get(tab));
  }

  /** Show the pane's tab and wait until the editor has made it the active tab (moving a tab moves the active one). */
  private async activate(paneId: string): Promise<boolean> {
    const term = this.byPane.get(paneId)?.term;
    if (!term) {
      return false;
    }
    term.show(false);
    for (let i = 0; i < 40; i++) {
      const active = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (vscode.window.activeTerminal === term && active?.input instanceof vscode.TabInputTerminal && active.label === term.name) {
        this.tabPane.set(active, paneId);
        return true;
      }
      await sleep(25);
    }
    return false;
  }

  /**
   * Put our tabs back in `order` (pane ids), within each editor group, in the slots they already take, e.g. after
   * reopening them with the window: tabs VS Code failed to draw are opened again last. Moving a tab means
   * activating it, so the tab that was active before is shown again at the end. Returns what went wrong, if
   * anything (a tab that never became active stops it, rather than moving another tab).
   */
  async arrange(order: readonly string[]): Promise<string | undefined> {
    const rank = new Map(order.map((paneId, i) => [paneId, i] as const));
    const rankOf = (paneId: string) => rank.get(paneId) ?? order.length;
    const before = vscode.window.tabGroups.activeTabGroup.activeTab;
    const beforePane = this.placedTabs().find((t) => t.tab === before)?.paneId;
    let moved = false;
    let problem: string | undefined;
    for (const column of new Set(this.placedTabs().map((t) => t.column))) {
      // One move at a time, read again from the tab bar after each; never more moves than tabs.
      for (let attempt = 0; attempt < this.byPane.size; attempt++) {
        const move = nextMove(this.placedTabs().filter((t) => t.column === column), rankOf);
        if (!move) {
          break;
        }
        if (!(await this.activate(move.tab.paneId))) {
          problem = `the tab of ${move.tab.paneId} didn't become active`;
          break;
        }
        await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'tab', value: move.to + 1 });
        moved = true;
      }
      if (problem) {
        break;
      }
    }
    if (!moved) {
      return problem;
    }
    if (beforePane) {
      this.byPane.get(beforePane)?.term.show(false);
    } else if (before?.input instanceof vscode.TabInputText) {
      await vscode.window.showTextDocument(before.input.uri, { viewColumn: before.group.viewColumn });
    } else if (before?.input instanceof vscode.TabInputTextDiff) {
      await vscode.commands.executeCommand('vscode.diff', before.input.original, before.input.modified, before.label, { viewColumn: before.group.viewColumn });
    }
    return problem;
  }

  /** The pane has a tab VS Code never opened (it failed to draw it). */
  undrawn(paneId: string): boolean {
    const pty = this.byPane.get(paneId)?.pty;
    return !!pty && !pty.opened;
  }

  /** Close the pane's tab and open a new one, keeping its place in the opening order. */
  replace(pane: Pane, opts: AttachOptions = {}): vscode.Terminal | undefined {
    const order = [...this.byPane.keys()];
    const e = this.byPane.get(pane.id);
    if (e) {
      this.byPane.delete(pane.id);
    }
    // Put back where it was (reicon): the new tab first, so closing the old one can't close its group (a group's
    // only tab) and send the new one to the next group. Otherwise the old one first, as before.
    if (e && !opts.place) {
      e.term.dispose();
    }
    const term = this.attach(pane, opts);
    if (e && opts.place) {
      e.term.dispose();
    }
    const at = (paneId: string) => {
      const i = order.indexOf(paneId);
      if (i < 0) {
        return order.length;
      }
      return i;
    };
    this.byPane = new Map([...this.byPane].sort(([a], [b]) => at(a) - at(b)));
    return term;
  }

  /**
   * The pane's tab shows the wrong icon: you started an agent in a shell (or it quit back to the shell) after the
   * tab opened. VS Code can't change a tab's icon, so `reicon` swaps the tab.
   */
  staleIcon(pane: Pane): boolean {
    const e = this.byPane.get(pane.id);
    if (!e || !live(e)) {
      return false;
    }
    const kind = iconKind(pane);
    if (e.starting) {
      if (kind !== 'shell' || Date.now() - (e.startingAt ?? 0) > STARTING_MS) {
        e.starting = false;
      } else {
        return false;
      }
    }
    return e.icon !== kind;
  }

  /**
   * Swap the pane's tab for a new one with the right icon. The tab you're in stays in front, in its place in its
   * group; one you aren't in opens without taking the focus.
   */
  async reicon(pane: Pane): Promise<boolean> {
    const e = this.byPane.get(pane.id);
    if (!e) {
      return false;
    }
    // Where the tab really is now (a tab dragged to another group or into the panel, or opened with "+", which never
    // stored one), from the tab bar; not in it: a panel tab.
    const placed = this.placedTabs().find((t) => t.paneId === pane.id);
    let place: { column?: vscode.ViewColumn; reveal: boolean };
    let index: number | undefined;
    let inFront = false;
    if (placed) {
      const shown = vscode.window.tabGroups.all.find((g) => g.viewColumn === placed.column)?.activeTab === placed.tab;
      if (!shown) {
        // Behind another tab of its group: a new tab would open in front of that one. Swapped once it shows.
        return false;
      }
      place = { column: placed.column, reveal: false };
      // In front: the editor tab you're in. activeTerminal alone stays set after you click into a file, and taking
      // the focus then would send your typing to the terminal.
      const group = vscode.window.tabGroups.activeTabGroup;
      inFront = vscode.window.activeTerminal === e.term && group.viewColumn === placed.column && group.activeTab === placed.tab;
      if (inFront) {
        index = placed.index;
      }
    } else {
      // A panel tab. VS Code doesn't say whether the panel has the keyboard, so never assume you're typing in it, and
      // only show the new tab if this one was the panel's (it stays the one shown, without the keyboard).
      place = { reveal: vscode.window.activeTerminal === e.term };
    }
    // A tab you aren't in opens politely: a pane another window controls stays with it (this tab may only have been
    // watching it). The one you're in takes it back, like a click: you're typing into it.
    const term = this.replace(pane, { preserveFocus: !inFront, polite: !inFront, place });
    // Only the tab you're in goes back to its position: moving one in another group would mean activating that group,
    // which takes the focus. Elsewhere the new tab is the group's last.
    if (index === undefined) {
      return true;
    }
    // Wait for the new tab to open (it's created at the end of the group), then put it back.
    await sleep(200);
    // Only the new tab: if it's slow to open, or you clicked another tab meanwhile, nothing else is moved.
    const now = vscode.window.tabGroups.activeTabGroup;
    const isNew = !!term && vscode.window.activeTerminal === term && now.activeTab?.label === term.name;
    if (isNew && now.activeTab?.input instanceof vscode.TabInputTerminal && now.tabs.indexOf(now.activeTab) !== index) {
      await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'tab', value: index + 1 });
    }
    return true;
  }

  /** Some tab lost its pane (Herdr stopped under it). */
  hasExited(): boolean {
    return [...this.byPane.values()].some((e) => !live(e));
  }

  /** Close tabs that lost their pane. */
  disposeExited() {
    this.closeWhere((e) => !live(e));
  }

  /**
   * The editor group for a new tab. Herdr tabs stay together: in the group that already shows them, else the
   * one they were in last (if it still exists), else the active group. Opening into "the active group" each
   * time split them whenever focus was in another group (e.g. a file opened beside the terminals).
   */
  private editorColumn(): vscode.ViewColumn {
    const groups = new Set(vscode.window.tabGroups.all.map((g) => g.viewColumn));
    const counts = new Map<vscode.ViewColumn, number>();
    for (const e of this.byPane.values()) if (live(e) && e.column && groups.has(e.column)) counts.set(e.column, (counts.get(e.column) ?? 0) + 1);
    const busiest = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (busiest) return busiest;
    if (this.lastColumn && groups.has(this.lastColumn)) return this.lastColumn;
    return vscode.window.tabGroups.activeTabGroup?.viewColumn ?? vscode.ViewColumn.One;
  }

  /**
   * Open (or show) the pane's tab. You asked for it here, so a tab showing it read-only takes control back;
   * `polite` (follow mode) leaves a pane another editor window has to that window and shows it read-only.
   */
  attach(pane: Pane, opts: AttachOptions = {}): vscode.Terminal | undefined {
    const existing = this.byPane.get(pane.id);
    if (existing && live(existing)) {
      if (!opts.polite) existing.pty?.takeBack();
      existing.term.show(opts.preserveFocus);
      return existing.term;
    }
    // Its stream ended (Herdr stopped or restarted): replace the dead tab.
    if (existing) {
      existing.term.dispose();
      this.byPane.delete(pane.id);
    }
    const where = this.location();
    // editorSplit: agents in the first editor group, shells in the second (created when needed).
    let column: vscode.ViewColumn | undefined;
    if (opts.place) {
      // Exactly where it was (reicon), whatever the location setting says.
      column = opts.place.column;
    } else if (where === 'editorSplit') {
      if (pane.isAgent) {
        column = vscode.ViewColumn.One;
      } else {
        column = vscode.ViewColumn.Two;
      }
    } else if (where !== 'panel') {
      column = opts.column ?? this.editorColumn();
    }
    let location: vscode.TerminalOptions['location'] = vscode.TerminalLocation.Panel;
    if (column !== undefined) {
      location = { viewColumn: column, preserveFocus: !!opts.preserveFocus };
    }
    const { name, iconPath } = this.look(pane, opts.startingAs);
    const pty = this.newPty(pane.id, { polite: opts.polite });
    const term = vscode.window.createTerminal({ name, pty, iconPath, location, isTransient: true });
    this.byPane.set(pane.id, {
      term,
      spaceId: pane.workspaceId,
      pty,
      column,
      name,
      seen: name,
      icon: iconKind(pane, opts.startingAs),
      starting: !!opts.startingAs && !pane.isAgent,
      startingAt: Date.now(),
    });
    if (where === 'editor' && column) this.lastColumn = column;
    this.changed();
    // An editor-area tab opens where `location` says. show() again could move it to the active group, so
    // only the panel needs it (createTerminal doesn't reveal the panel).
    if (column === undefined && (opts.place?.reveal ?? true)) {
      term.show(opts.preserveFocus);
    }
    return term;
  }

  /**
   * Track a terminal the editor created itself (the "+" button with a Herdr profile), so it counts as
   * attached, closes on space switch and is reused when you click its row.
   */
  adopt(paneId: string, spaceId: string, term: vscode.Terminal, pty?: PaneTab, name = term.name, startingAs?: string) {
    // A tab the pane already had (e.g. one whose stream ended) would be left open and untracked: close it.
    const old = this.byPane.get(paneId);
    if (old && old.term !== term) {
      old.term.dispose();
    }
    this.byPane.set(paneId, { term, spaceId, pty, name, seen: term.name, icon: startingAs ?? 'shell', starting: !!startingAs, startingAt: Date.now() });
    if (name !== term.name) {
      pty?.setName(name);
    }
    this.changed();
  }

  /** The space of a live tab we track, e.g. the active one. */
  spaceOf(term: vscode.Terminal | undefined): string | undefined {
    for (const e of this.byPane.values()) {
      if (e.term === term && live(e)) {
        return e.spaceId;
      }
    }
    return undefined;
  }

  /** Rename an open tab after its pane was renamed in Herdr, without focusing it. */
  rename(paneId: string, name: string) {
    const e = this.byPane.get(paneId);
    if (!e || e.name === name) return;
    e.name = name;
    e.pty?.setName(name);
  }

  /** Detach (close) tabs belonging to other spaces. */
  closeOtherSpaces(keepSpaceId: string) {
    this.closeWhere((e) => e.spaceId !== keepSpaceId);
  }

  /** Detach (close) this space's tabs, e.g. when the space moves to a window of its own. */
  closeSpace(spaceId: string) {
    this.closeWhere((e) => e.spaceId === spaceId);
  }

  /** Drop terminals whose pane no longer exists in Herdr. */
  prune(livePaneIds: Set<string>) {
    this.closeWhere((_, paneId) => !livePaneIds.has(paneId));
  }

  private closeWhere(pred: (e: Entry, paneId: string) => boolean) {
    let closed = false;
    for (const [k, e] of this.byPane) {
      if (pred(e, k)) {
        e.term.dispose();
        this.byPane.delete(k);
        closed = true;
      }
    }
    if (closed) {
      this.changed();
    }
  }

  dispose() {
    this.sub.dispose();
    for (const d of this.tabSubs) {
      d.dispose();
    }
    clearInterval(this.namePoll);
    this.namePoll = undefined;
  }
}
