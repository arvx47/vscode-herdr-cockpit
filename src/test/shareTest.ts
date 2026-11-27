// shareEqual(): the sidebar keeps unchanged parts of its state as the same objects, so memoized rows skip a redraw.
import * as assert from 'assert';
import { shareEqual } from '../util/share';

const a = { id: 'w1:p1', name: 'Claude', chips: ['main'] };
const b = { id: 'w1:p2', name: 'Codex', chips: [] as string[] };
const prev = { spaces: [{ id: 'w1', agents: [a, b] }], count: 2 };

const same = shareEqual(prev, JSON.parse(JSON.stringify(prev)));
assert.strictEqual(same, prev, 'nothing changed: the previous state itself');

const changed = JSON.parse(JSON.stringify(prev));
changed.spaces[0].agents[1].name = 'Codex 2';
const out = shareEqual(prev, changed);
assert.notStrictEqual(out, prev, 'something changed: a new state');
assert.strictEqual(out.spaces[0].agents[0], a, 'the unchanged row keeps its object');
assert.notStrictEqual(out.spaces[0].agents[1], b, 'the changed row is new');
assert.strictEqual(out.spaces[0].agents[1].chips, b.chips, '…but its unchanged parts are shared');
assert.deepStrictEqual(out, changed, 'equal to what came');

const moved = JSON.parse(JSON.stringify(prev));
moved.spaces[0].agents.reverse();
const outMoved = shareEqual(prev, moved);
assert.strictEqual(outMoved.spaces[0].agents[0], b, 'a row that moved keeps its object (matched by id)');
assert.strictEqual(outMoved.spaces[0].agents[1], a, 'the other one too');
assert.notStrictEqual(outMoved.spaces[0].agents, prev.spaces[0].agents, 'but the list is new: its order changed');

const removedKey = { spaces: prev.spaces };
assert.notStrictEqual(shareEqual(prev, removedKey), prev, 'a key gone is a change');
const added = { ...JSON.parse(JSON.stringify(prev)), extra: undefined };
assert.notStrictEqual(shareEqual(prev, added), prev, 'a key added is a change, even undefined');
assert.strictEqual(shareEqual(undefined, prev), prev, 'no previous state: what came');
assert.deepStrictEqual(shareEqual([1, 2], [1, 3]), [1, 3], 'lists without ids: by position');
console.log('✓ shareEqual: unchanged rows keep their objects (by id when they move), changes come through');
