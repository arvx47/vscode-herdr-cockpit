// Structural sharing for the sidebar's state: each update arrives as new JSON, so every row looked changed to React.
// No imports at all: it's bundled into the webview (webview/sidebar/App.tsx) and tested in Node (test/shareTest.ts).

function isPlain(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The `id` of every item when they all have a distinct string one (rows, spaces), else undefined. */
function idsOf(items: unknown[]): string[] | undefined {
  const ids: string[] = [];
  for (const item of items) {
    if (!isPlain(item) || typeof item.id !== 'string') {
      return undefined;
    }
    ids.push(item.id);
  }
  if (new Set(ids).size !== ids.length) {
    return undefined;
  }
  return ids;
}

/**
 * `next`, reusing every part of `prev` that is equal to it (deeply): an unchanged row keeps the very same object, so
 * a memoized component can skip it. Items of a list with ids are matched by id, so a row that moved keeps its object;
 * otherwise by position. Returns `prev` itself when nothing changed.
 */
export function shareEqual<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) {
    return next;
  }
  if (Array.isArray(prev) && Array.isArray(next)) {
    const prevIds = idsOf(prev);
    const nextIds = idsOf(next);
    const byId = new Map<string, unknown>();
    if (prevIds && nextIds) {
      prev.forEach((item, i) => byId.set(prevIds[i], item));
    }
    let same = prev.length === next.length;
    const out = next.map((item, i) => {
      let old: unknown = prev[i];
      if (nextIds && byId.size) {
        old = byId.get(nextIds[i]);
      }
      const shared = shareEqual(old, item);
      if (shared !== prev[i]) {
        same = false;
      }
      return shared;
    });
    if (same) {
      return prev as T;
    }
    return out as T;
  }
  if (isPlain(prev) && isPlain(next)) {
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(prev).length;
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const shared = shareEqual(prev[k], next[k]);
      if (!(k in prev) || shared !== prev[k]) {
        same = false;
      }
      out[k] = shared;
    }
    if (same) {
      return prev as T;
    }
    return out as T;
  }
  return next;
}
