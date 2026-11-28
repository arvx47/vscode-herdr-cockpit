// Which window a space opens in (src/windows/placement.ts), case by case.
import * as assert from 'assert';
import { closedSpaceFolders, decidePlacement, followsInto, insideFolders, isHomeOrAbove, PlaceFacts } from '../windows/placement';

const base: PlaceFacts = { pane: false, mode: 'folder', ownWindow: false, openHere: false, mounted: false, otherWindow: false, hasFolders: true };
const cases: [string, Partial<PlaceFacts>, ReturnType<typeof decidePlacement>][] = [
  ['right-click Open in Its Own Window, already its window', { how: 'window', ownWindow: true }, 'here'],
  ['right-click Open in Its Own Window', { how: 'window' }, 'window'],
  ['right-click Add to This Window', { how: 'workspace', otherWindow: true }, 'add'],
  ['space open here, folder mode', { openHere: true, mounted: true }, 'add'],
  ['space open here, workspace mode, space clicked', { openHere: true, mounted: true, mode: 'workspace' }, 'here'],
  ['space open here, workspace mode, pane clicked', { openHere: true, mounted: true, mode: 'workspace', pane: true }, 'add'],
  ['tabs here but its folder moved, pane clicked', { openHere: true, mounted: false, pane: true }, 'stay'],
  ['its folder is inside one of ours, space clicked: its tabs here, nothing mounted', { openHere: true, mounted: false, insideFolder: true }, 'stay'],
  ['its folder is inside one of ours, workspace mode', { openHere: true, mounted: false, insideFolder: true, mode: 'workspace' }, 'stay'],
  ['another window has it', { otherWindow: true }, 'window'],
  ['another window has it, workspace mode', { otherWindow: true, mode: 'workspace' }, 'window'],
  ['workspace mode, nobody has it', { mode: 'workspace' }, 'askHub'],
  ['folder mode, window without folders', { hasFolders: false }, 'window'],
  ['folder mode, remembered: add here', { remembered: 'workspace' }, 'add'],
  ['folder mode, remembered: own window', { remembered: 'window' }, 'window'],
  ['folder mode, nothing remembered', {}, 'ask'],
  ['a session of this window, single-folder window: opens here, nothing mounted (a reload would end it)', { local: true }, 'stay'],
  ['a session of this window, window without folders', { local: true, hasFolders: false }, 'stay'],
  ['a session of this window, right-click Open in Its Own Window: still here', { local: true, how: 'window' }, 'stay'],
  ['a session of this window, workspace file: mounted at the end', { local: true, workspaceFile: true }, 'add'],
  ['a session of this window, workspace file, folder inside ours', { local: true, workspaceFile: true, openHere: true, insideFolder: true }, 'stay'],
  ['a session of this window, workspace mode', { local: true, mode: 'workspace', workspaceFile: true }, 'add'],
  ['a session of another window: opens in that window', { local: true, elsewhere: true }, 'window'],
  ['a session of another window, even with a workspace file here', { local: true, elsewhere: true, workspaceFile: true }, 'window'],
];
for (const [what, facts, expected] of cases) {
  assert.strictEqual(decidePlacement({ ...base, ...facts }), expected, what);
}
console.log(`✓ placement: ${cases.length} cases`);

assert.strictEqual(followsInto({ otherWindow: true, mode: 'workspace', hub: true, mounted: true }), false, "another window's space stays there");
assert.strictEqual(followsInto({ otherWindow: false, mode: 'folder', hub: false, mounted: false }), false, "a space's own window doesn't follow elsewhere");
assert.strictEqual(followsInto({ otherWindow: false, mode: 'folder', hub: false, mounted: true }), true, 'into a space it has, it follows');
assert.strictEqual(followsInto({ otherWindow: false, mode: 'folder', hub: true, mounted: false }), true, 'the Cockpit window follows everywhere');
assert.strictEqual(followsInto({ otherWindow: false, mode: 'workspace', hub: false, mounted: false }), true, 'workspace mode follows');
console.log('✓ follow mode');

// A space whose shell cd'd into a subfolder still belongs to the window on the folder above it
assert.ok(insideFolders('/code/repo/src', ['/code/repo']));
assert.ok(insideFolders('/code/repo/a/b', ['/elsewhere', '/code/repo']));
assert.ok(!insideFolders('/code/repo', ['/code/repo']), 'the folder itself is "mounted", not inside');
assert.ok(insideFolders('/code/repo/..scratch', ['/code/repo']), 'a subfolder whose name starts with ..');
assert.ok(!insideFolders('/code/other', ['/code/repo']), 'a sibling is outside');
assert.ok(!insideFolders('/code/repo-2', ['/code/repo']), 'a sibling with the same prefix is not inside');
assert.ok(!insideFolders('/code', ['/code/repo']), 'a parent is not inside');
assert.ok(!insideFolders('/home/me/code/repo', ['/home/me'], '/home/me'), 'nothing is inside the home folder');
assert.ok(!insideFolders('/home/me/code/repo', ['/'], '/home/me'), 'nothing is inside a folder above home');
assert.ok(insideFolders('/home/me/code/repo/src', ['/home/me', '/home/me/code/repo'], '/home/me'), 'a real folder next to home still counts');
assert.ok(insideFolders('/home/me/code/repo/src', ['/home/me/code/repo'], '/home/me'), 'a folder inside home still counts');
console.log('✓ spaces in a subfolder of this window');

console.log('\nplacement tests passed');

// Folders of closed spaces leave the window.
{
  const managed = [
    { path: '/code/a', name: 'a' },
    { path: '/code/b', name: 'b' },
    { path: '/code/c', name: 'c' },
    { path: '/code/d', name: 'old-d' },
  ];
  const spaces = [
    { id: 'w1', label: 'a', cwd: '/code/a' },
    { id: 'w2', label: 'b-renamed', cwd: '/code/b/src' },
    { id: 'w4', label: 'd', cwd: '/elsewhere' },
  ];
  assert.deepStrictEqual(closedSpaceFolders(managed, spaces, new Map()), ['/code/c', '/code/d'], 'c and d have no space');
  assert.deepStrictEqual(closedSpaceFolders(managed, spaces, new Map([['w4', '/code/d']])), ['/code/c'], 'd is still remembered by a live space');
  assert.deepStrictEqual(closedSpaceFolders(managed, spaces, new Map([['w9', '/code/c']])), ['/code/c', '/code/d'], 'remembered by a closed space');
  assert.deepStrictEqual(closedSpaceFolders(managed, [{ id: 'w5', label: 'c' }], new Map()), ['/code/a', '/code/b', '/code/d'], 'a label match keeps it');
  assert.deepStrictEqual(closedSpaceFolders(managed, [], new Map()), ['/code/a', '/code/b', '/code/c', '/code/d'], 'every space closed');
}

// The home folder and the ones above it.
assert.ok(isHomeOrAbove('/home/me', '/home/me'));
assert.ok(isHomeOrAbove('/home', '/home/me'));
assert.ok(isHomeOrAbove('/', '/home/me'));
assert.ok(!isHomeOrAbove('/home/me/code', '/home/me'));
assert.ok(!isHomeOrAbove('/home/other', '/home/me'));
