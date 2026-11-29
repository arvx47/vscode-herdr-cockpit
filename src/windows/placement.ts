// Which window a space (or one of its panes) opens in, as plain decisions: extension.ts gathers the facts
// (folders, other windows' records, settings) and carries the decision out. No vscode imports (test/placementTest.ts).
import * as path from 'path';

/** Where a space this window doesn't have goes: its own window, or added to this workspace. */
export type Placement = 'window' | 'workspace';

/** herdr.windowMode: each space in a window of its own, or all spaces as folders of one workspace. */
export type WindowMode = 'folder' | 'workspace';

export interface PlaceFacts {
  /** An explicit choice (right-click Open in Its Own Window / Add to This Window). */
  how?: Placement;
  /** A pane of the space was clicked (else the space itself). */
  pane: boolean;
  mode: WindowMode;
  /** This window is the space's own: its only folder is the space's. */
  ownWindow: boolean;
  /** The space is open in this window (its folder is one of ours, or its tabs are here). */
  openHere: boolean;
  /** The space's current folder is mounted here. */
  mounted: boolean;
  /** The space's folder is inside one of this window's folders (a subfolder), without being one of them. */
  insideFolder?: boolean;
  /** Another window of this editor has the space. */
  otherWindow: boolean;
  /** This window has a folder. */
  hasFolders: boolean;
  /** "Always…" chosen for this window. */
  remembered?: Placement;
  /**
   * The session lives in this window (a driver without a server): its spaces can't open in another one, and mounting a
   * folder must not restart the extension host (which would end the panes).
   */
  local?: boolean;
  /** This window has a workspace file (saved or untitled multi-root): adding a folder at the end restarts nothing. */
  workspaceFile?: boolean;
  /** With `local`: another window's session runs the space, so it opens there. */
  elsewhere?: boolean;
}

/**
 * - here: switch this window to the space
 * - add: mount it next to this window's folders
 * - stay: its tabs are here already; open the pane, mount nothing
 * - window: open it in its own window (the one that has it, else a new one)
 * - askHub: workspace mode outside the Cockpit window: offer the Cockpit window (or use this one)
 * - ask: folder mode: ask own window or this one (unless remembered)
 */
export type PlaceDecision = 'here' | 'add' | 'stay' | 'window' | 'askHub' | 'ask';

/**
 * `p` is inside one of `folders` (a subfolder; the folder itself doesn't count). Plain paths, no file system:
 * this runs for every space on every redraw. A space's folder is its first pane's current one, so a shell that
 * `cd`s into `repo/src` still belongs to a window on `repo`. A folder that is `home` or one above it (`/`) doesn't
 * count: every other space's folder is inside it, so a space mounted at `~` would pull them all into this window.
 */
export function insideFolders(p: string, folders: readonly string[], home?: string): boolean {
  return folders.some((f) => {
    if (home && contains(f, home)) {
      return false;
    }
    return contains(f, p) && path.relative(f, p) !== '';
  });
}

/**
 * `p` is the home folder or a folder above it (`/`). As a workspace folder it holds every file you have: other
 * extensions search their workspace folders (for package.json, schema.prisma…) without .gitignore and following
 * links, which kept every core busy for minutes after each reload (user report, 0.3.103).
 */
export function isHomeOrAbove(p: string, home: string): boolean {
  return contains(p, home);
}

/** `p` is `folder` or inside it. */
function contains(folder: string, p: string): boolean {
  const rel = path.relative(folder, p);
  // Outside: "..", or "../…" (not a folder named "..scratch").
  const outside = rel === '..' || rel.startsWith('..' + path.sep);
  return !outside && !path.isAbsolute(rel);
}

export function decidePlacement(f: PlaceFacts): PlaceDecision {
  // A session of this window: its spaces open here (another window's open in that window). Only a workspace file takes a folder without a restart
  // (a single-folder or empty window would reload), so elsewhere nothing is mounted.
  if (f.local) {
    if (f.elsewhere) {
      return 'window';
    }
    if (f.workspaceFile && !(f.openHere && !f.mounted && (f.pane || f.insideFolder))) {
      return 'add';
    }
    return 'stay';
  }
  if (f.how === 'window') {
    if (f.ownWindow) {
      return 'here';
    }
    return 'window';
  }
  if (f.how === 'workspace') {
    return 'add';
  }
  // 1. The space is open in this window: a pane opens here, next to the other spaces (nothing is swapped out).
  if (f.openHere) {
    // Its tabs are here but its shell moved to another folder, or its folder is inside one of ours: open it
    // here and mount nothing (a single-folder window would have to reload to take another folder).
    if (!f.mounted && (f.pane || f.insideFolder)) {
      return 'stay';
    }
    if (f.pane || f.mode === 'folder') {
      return 'add';
    }
    return 'here'; // workspace mode, the space itself clicked: switch to it as before
  }
  // 2. Another window has it: open it there.
  if (f.otherWindow) {
    return 'window';
  }
  if (f.mode === 'workspace') {
    return 'askHub';
  }
  // 3. Folder mode. A window without a folder becomes the space's window; otherwise ask (or what was remembered).
  if (!f.hasFolders) {
    return 'window';
  }
  if (f.remembered === 'workspace') {
    return 'add';
  }
  if (f.remembered === 'window') {
    return 'window';
  }
  return 'ask';
}

/**
 * Follow mode: should this window switch to the space Herdr just focused? Not when another window has it; and in
 * folder mode a window of its own only follows into its own space (the Cockpit window follows everywhere).
 */
export function followsInto(f: { otherWindow: boolean; mode: WindowMode; hub: boolean; mounted: boolean }): boolean {
  if (f.otherWindow) {
    return false;
  }
  if (f.mode === 'folder' && !f.hub && !f.mounted) {
    return false;
  }
  return true;
}

/**
 * Which of the folders this extension added (`managed`: path and the space label it was named after) belong to a
 * space that's gone from Herdr, so they leave the window. A folder stays while some space is still in it (its
 * folder, or a subfolder its shell `cd`'d into), had it here (`remembered`: space id → the folder it had), or has
 * the label it was named after (ids change across Herdr restarts). Paths are normalized by the caller.
 */
export function closedSpaceFolders(
  managed: readonly { path: string; name: string }[],
  spaces: readonly { id: string; label: string; cwd?: string }[],
  remembered: ReadonlyMap<string, string>,
): string[] {
  const live = new Set(spaces.map((s) => s.id));
  return managed
    .filter((f) => {
      for (const s of spaces) {
        if (s.label === f.name) {
          return false;
        }
        if (s.cwd && contains(f.path, s.cwd)) {
          return false;
        }
      }
      for (const [id, folder] of remembered) {
        if (live.has(id) && folder === f.path) {
          return false;
        }
      }
      return true;
    })
    .map((f) => f.path);
}
