// Action cards and steps (docs/runtime-spec.md §8.5, §12.3 "window"; WR3): a call is drawn by the class and the facets
// the core computed for it through the runtime's tool map, never by the runtime's tool name. Every class renders; a call
// that changes several files lists each; a tool map's own label names the call; every input key lands in exactly one
// part; a class the window does not know is `other`; the raw call folds under 「原始调用」. The pure halves (src/call.ts,
// src/controls.ts) are loaded directly; the views are read as text where a rule lives in their markup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const call = await import('../src/call.ts');
const { APP_TOOL_IDS, classVerb, toolLabel, toolTarget } = await import('../src/controls.ts');
const { makeI18n } = await import('../src/i18n/make.ts');
const { CATALOGS } = await import('../src/i18n/locales.ts');
const { regLabel } = await import('../src/runtimes.ts');
const { describeCall, coveredKeys, flatParts } = call;
const src = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const IDS = ['zh-CN', 'en'];
const i18n = { 'zh-CN': makeI18n('zh-CN'), en: makeI18n('en') };

/** An action as the core sends it beside the raw call (lib.rs `Action::view`), and one file a write or an edit changes. */
const A = (cls, facets, over = {}) => ({ class: cls, target: '', facets, unrecognized: [], malformed: [], escapes: [], label: null, ...over });
const T = (path, over = {}) => ({ path, change: 'replace', to: null, content: null, edits: [], cell: null, diff: null, ...over });
const W = 'C:\\code\\acme-web';

/** One call of every class, as the Claude Code, pi and ACP maps class them (Appendix C), with the keys each map lists. */
const CALLS = {
  read: [{ path: `${W}\\src\\a.ts`, offset: 1, limit: 400 }, A('read', { paths: [`${W}\\src\\a.ts`] }, { target: `${W}\\src\\a.ts` })],
  write: [{ file_path: `${W}\\vite.config.ts`, content: 'export default {};\n' }, A('write', { targets: [T(`${W}\\vite.config.ts`, { content: 'export default {};\n' })] }, { target: `${W}\\vite.config.ts` })],
  edit: [{ file_path: 'x.ts', old_string: 'a', new_string: 'b', replace_all: true }, A('edit', { targets: [T('x.ts', { edits: [{ old: 'a', new: 'b', all: true }] })] }, { target: 'x.ts' })],
  run_command: [{ command: 'pnpm test', description: 'Run the tests', timeout: 120000, run_in_background: true }, A('run_command', { command: 'pnpm test', shell: 'bash', background: true, timeout_ms: 120000 }, { target: 'pnpm test' })],
  search: [{ pattern: 'validateEmail', path: `${W}\\src`, glob: '**/*.ts', output_mode: 'files_with_matches' }, A('search', { root: `${W}\\src`, content_pattern: 'validateEmail', file_glob: '**/*.ts' }, { target: `${W}\\src` })],
  list: [{ path: 'C:\\Users\\dev\\.ssh', limit: 50 }, A('list', { paths: ['C:\\Users\\dev\\.ssh'] }, { target: 'C:\\Users\\dev\\.ssh' })],
  web_fetch: [{ url: 'https://docs.example.com/x', prompt: 'p' }, A('web_fetch', { url: 'https://docs.example.com/x' }, { target: 'https://docs.example.com/x' })],
  web_search: [{ query: 'zod email', allowed_domains: ['zod.dev'] }, A('web_search', { query: 'zod email' }, { target: 'zod email' })],
  spawn_agent: [{ description: 'Review', prompt: 'Read src/auth.', subagent_type: 'code-reviewer', model: 'sonnet', run_in_background: true }, A('spawn_agent', { agent_kind: 'code-reviewer', model: 'sonnet', prompt: 'Read src/auth.', background: true })],
  ask_user: [{ questions: [{ question: 'Keep it?', options: [{ label: 'Yes' }, { label: 'No' }] }] }, A('ask_user', { questions: [{ question: 'Keep it?', options: [{ label: 'Yes' }, { label: 'No' }] }] })],
  plan: [{ todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'pending' }] }, A('plan', { entries: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'pending' }] })],
  workflow: [{ script: 'export default async () => {}', description: 'fan out' }, A('workflow', { script: 'export default async () => {}' })],
  skill: [{ skill: 'pdf' }, A('skill', { name: 'pdf' })],
  app_tool: [{ check: 'typecheck' }, A('app_tool', { id: 'run_check' }, { target: 'run_check', unrecognized: ['check'] })],
  internal: [{ query: 'notebook', max_results: 5 }, A('internal', {})],
  other: [{ workflow: 'release.yml', ref: 'main', inputs: { publish: true } }, A('other', { server: 'ci', tool: 'dispatch' }, { target: 'dispatch', unrecognized: ['workflow', 'ref', 'inputs'] })],
};
/** Every key of a part list, counted: a key in two parts would be shown twice, one in none not at all. */
const keyCounts = (parts) => flatParts(parts).flatMap((p) => p.keys).reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map());
/** A part's label in a language: a catalog key rendered, or the key as the runtime named it. */
const say = (id, l) => ('data' in l ? l.data : i18n[id].tx(l));

test('every class renders: its card has parts, its verb and its label in both languages, every part named (runtime-spec §8.5)', () => {
  assert.deepEqual(Object.keys(CALLS), call.ACTION_CLASSES, 'a call of every class, in §1.1\'s order');
  for (const [cls, [input, action]] of Object.entries(CALLS)) {
    const parts = describeCall(input, { action });
    assert.ok(parts.length > 0, cls);
    for (const id of IDS) {
      for (const k of [classVerb(cls), toolLabel({ class: cls }).k]) {
        assert.ok(CATALOGS[id].has(k), `${id} ${k}`);
        if (id === 'en') assert.doesNotMatch(CATALOGS.en.get(k), /[\u3400-\u9fff]/, k);
      }
      for (const p of flatParts(parts)) if (p.kind !== 'target') assert.ok(say(id, p.label).length > 0, `${id} ${cls} ${p.key}: a part is named`);
    }
  }
  // the parts each class draws from its facets (§8.5's "Card body by class"), before the input's other keys
  const kinds = (cls) => describeCall(CALLS[cls][0], { action: CALLS[cls][1] }).map((p) => [p.kind, p.key]);
  assert.deepEqual(kinds('read'), [['path', '@paths.0'], ['field', 'offset'], ['field', 'limit']]);
  assert.deepEqual(kinds('write'), [['path', '@t0.path'], ['text', '@t0.content']]);
  assert.deepEqual(kinds('run_command'), [['text', '@command'], ['field', '@shell'], ['field', '@timeout'], ['flag', '@background'], ['said', 'description'], ['field', 'run_in_background']]);
  assert.deepEqual(kinds('search'), [['path', '@root'], ['field', '@content'], ['field', '@glob'], ['field', 'output_mode']]);
  assert.deepEqual(kinds('list'), [['path', '@paths.0'], ['field', 'limit']]);
  assert.deepEqual(kinds('web_fetch'), [['field', '@url'], ['text', 'prompt']], 'a prompt is text by nature: a block');
  assert.deepEqual(kinds('web_search'), [['field', '@query'], ['text', 'allowed_domains']]);
  assert.deepEqual(kinds('spawn_agent'), [['field', '@kind'], ['text', '@prompt'], ['flag', '@background'], ['said', 'description'], ['field', 'model'], ['field', 'run_in_background']]);
  // a class whose card shows the input's own fields: every key under its own name
  for (const cls of ['ask_user', 'plan', 'workflow', 'skill', 'app_tool', 'internal', 'other']) assert.ok(kinds(cls).every(([, key]) => !key.startsWith('@')), cls);
  // the labels of the facet parts, in both languages (Appendix B call.field.*, action.background)
  const labels = (cls, id) => describeCall(CALLS[cls][0], { action: CALLS[cls][1] }).map((p) => say(id, p.label));
  assert.deepEqual(labels('run_command', 'en'), ['Command', 'Run by', 'Time limit (ms)', 'Runs in the background', "The agent's description (its own words, unverified)", 'run_in_background']);
  assert.deepEqual(labels('run_command', 'zh-CN'), ['命令', '由谁运行', '时限（毫秒）', '在后台运行', 'agent 写的说明（它自己的话，未验证）', 'run_in_background']);
  assert.deepEqual(labels('search', 'en'), ['Path', 'Query', 'Pattern', 'output_mode']);
  // the verbs of the card heads (Appendix B), as the owner reads them
  assert.deepEqual(['write', 'run_command', 'other'].map((c) => i18n['zh-CN'].t(classVerb(c))), ['写文件', '运行命令', '没有归类的工具']);
  assert.deepEqual(['edit', 'app_tool', 'internal'].map((c) => i18n.en.t(classVerb(c))), ['Edit a file', 'Use a Secure ADE tool', 'Agent bookkeeping']);
});

test('every input key lands in exactly one part, a key the map does not list stands for no facet and is marked (§1.1, §8.5)', () => {
  for (const [cls, [input, action]] of Object.entries(CALLS)) {
    const counts = keyCounts(describeCall(input, { action }));
    assert.deepEqual([...counts.keys()].sort(), Object.keys(input).sort(), `${cls}: every key`);
    for (const [k, n] of counts) assert.equal(n, 1, `${cls}: ${k} once`);
  }
  // a key whose value a facet holds stands for that facet's part, unless the map does not list it or names it an escape:
  // written first, with the same values, those keys still stand apart (a second file's path never hides under the first's)
  const input = { path: 'a.ts', backup: 'x', file_path: 'a.ts', content: 'x' };
  const parts = describeCall(input, { action: A('write', { targets: [T('a.ts', { content: 'x' })] }, { unrecognized: ['path', 'backup'], escapes: ['path'] }) });
  assert.deepEqual(parts.map((p) => [p.key, p.keys, p.mark ?? null]), [['@t0.path', ['file_path'], null], ['@t0.content', ['content'], null], ['path', ['path'], true], ['backup', ['backup'], true]]);
  // marked only where the class's rule reads facets: plan, internal, app_tool and other carry the runtime's own keys
  for (const cls of call.UNMARKED_CLASSES) {
    const p = describeCall({ q: 'x' }, { action: A(cls, {}, { unrecognized: ['q'] }) });
    assert.equal(p[0].mark, undefined, cls);
  }
  for (const cls of ['read', 'run_command', 'spawn_agent', 'skill']) assert.equal(describeCall({ q: 'x' }, { action: A(cls, {}, { unrecognized: ['q'] }) })[0].mark, true, cls);
  // a long value of a key the map does not list is a marked block
  assert.deepEqual(describeCall({ env: { CI: '1' } }, { action: A('run_command', {}, { unrecognized: ['env'] }) }).map((p) => [p.kind, p.mark]), [['text', true]]);
  // a yes/no stands for no key: two keys may both say true (Bash's run_in_background and dangerouslyDisableSandbox)
  const bash = describeCall({ command: 'ls', dangerouslyDisableSandbox: true, run_in_background: true }, { action: A('run_command', { command: 'ls', background: true }) });
  assert.deepEqual(bash.map((p) => p.key), ['@command', '@background', 'dangerouslyDisableSandbox', 'run_in_background']);
  // a value written by the runtime in another key order is the same value (the core's JSON sorts keys)
  assert.equal(call.sameValue({ b: [1, { y: 2, x: 1 }], a: null }, { a: null, b: [1, { x: 1, y: 2 }] }), true);
  assert.equal(call.sameValue({ a: 1 }, { a: 1, b: undefined }), false);
  assert.equal(call.sameValue([1, 2], { 0: 1, 1: 2, length: 2 }), false);
  // an input that is not an object (the core: malformed "input") is shown whole
  assert.deepEqual(describeCall('rm -rf /', { action: A('run_command', {}, { malformed: ['input'] }) }).map((p) => [p.kind, p.key, p.value]), [['text', '(input)', 'rm -rf /']]);
  // keys named like what every object inherits are the call's own keys (W7)
  const proto = JSON.parse('{"constructor":"a","__proto__":"b","toString":"c"}');
  assert.deepEqual([...coveredKeys(describeCall(proto, { action: A('other', {}) }))].sort(), ['__proto__', 'constructor', 'toString']);
});

test('several targets: one group per file, its path and how it changes in the group\'s head, its own diff inside; the count in the card\'s head (§8.5)', () => {
  const changes = [
    T('src/a.ts', { diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n' }),
    T('src/b.ts', { change: 'move', to: 'src/c.ts' }),
    T('src/old.ts', { change: 'delete' }),
  ];
  const input = { patch: 'one patch, three files', reason: 'rename' };
  const action = A('edit', { targets: changes }, { target: 'src/a.ts (+2)', unrecognized: ['patch', 'reason'] });
  // without the core's diff: each group shows the runtime's own diff where it gave one
  const bare = describeCall(input, { diff: null, action });
  assert.deepEqual(bare.map((p) => [p.kind, p.key]), [['target', '@t0'], ['target', '@t1'], ['target', '@t2'], ['field', 'patch'], ['field', 'reason']]);
  assert.deepEqual(bare.slice(0, 3).map((p) => [p.path, p.change, p.to]), [['src/a.ts', 'replace', null], ['src/b.ts', 'move', 'src/c.ts'], ['src/old.ts', 'delete', null]]);
  assert.deepEqual(bare[0].parts.map((p) => [p.kind, p.label, p.text]), [['diff', { k: 'call.field.diff' }, changes[0].diff]]);
  assert.deepEqual([bare[1].parts, bare[2].parts], [[], []], 'a move and a delete say it in the group\'s head');
  // the core's diff (MR.4, approval.rs view): one file after another, the runtime's own diff among them; each group gets
  // its file's section (named relative to the worktree), one no target names comes first, the cut marks the last
  const gone = '--- a/src/old.ts\n+++ b/src/old.ts\n@@ -1 +0,0 @@\n-gone\n';
  const stray = '--- a/src/z.ts\n+++ b/src/z.ts\n@@ -1 +1 @@\n-y\n+z\n';
  const parts = describeCall(input, { diff: changes[0].diff + stray + gone, truncated: true, action });
  assert.deepEqual(parts.map((p) => [p.kind, p.key]), [['diff', '@diff.0'], ['target', '@t0'], ['target', '@t1'], ['target', '@t2'], ['field', 'patch'], ['field', 'reason']]);
  assert.deepEqual([parts[0].text, parts[0].truncated], [stray, false]);
  assert.deepEqual(parts[1].parts.map((p) => [p.kind, p.text, p.truncated]), [['diff', changes[0].diff, false]], 'the runtime\'s diff once, as the core sent it');
  assert.deepEqual(parts[2].parts, []);
  assert.deepEqual(parts[3].parts.map((p) => [p.kind, p.text, p.truncated]), [['diff', gone, true]]);
  assert.deepEqual(keyCounts(parts), keyCounts(bare), 'the same keys, each once');
  // the agent's own keys are fields, each once, marked: ACP's raw input is its own (C.3 `keys: null`)
  assert.deepEqual([...coveredKeys(parts)].sort(), ['patch', 'reason']);
  assert.equal(parts[4].mark, true);
  // one target: its parts flat, the core's diff first; a delete or a move as a badge
  const one = describeCall({ path: 'x' }, { diff: '--- a/x\n+++ b/x\n', action: A('write', { targets: [T('x', { change: 'delete' })] }) });
  assert.deepEqual(one.map((p) => [p.kind, p.key]), [['path', '@t0.path'], ['flag', '@t0.change'], ['diff', '@t0.diff']]);
  assert.deepEqual(one[1].label, { k: 'action.change.delete' });
  const moved = describeCall({ from: 'a', to: 'b' }, { action: A('write', { targets: [T('a', { change: 'move', to: 'b' })] }) });
  assert.deepEqual(moved.map((p) => [p.key, p.keys]), [['@t0.path', ['from']], ['@t0.change', ['to']]]);
  assert.equal(say('en', moved[1].label), 'Move to b');
  // the count in the card's head, in both languages
  assert.equal(i18n.en.t('action.targets', { n: 3 }), '3 files');
  assert.equal(i18n.en.t('action.targets', { n: 1 }), '1 file');
  assert.equal(i18n['zh-CN'].t('action.targets', { n: 3 }), `3${String.fromCharCode(0xa0)}个文件`);
  // a group starts open (what is approved can be read) and folds for the next; 允许 still waits for its folded texts
  const card = src('views/Approval.tsx');
  assert.match(card, /const \[shut, setShut\] = useState\(false\);/);
  assert.match(card, /const folded = all\.filter\(\(x\) => foldable\(x\) && !open\.has\(x\.key\)\)\.length;/, 'every folded text of every group counts');
  assert.match(card, /\{n > 1 && <span className="badge mute axn-count">\{t\('action\.targets', \{ n \}\)\}<\/span>\}/);
});

test('the diff of several files splits by the names its headers give; a target finds its file by its path\'s end', () => {
  assert.deepEqual(call.diffSections('--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n--- a/d.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-z\n').map((x) => [x.name, x.text]),
    [['a.ts', '--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n'], ['d.ts', '--- a/d.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-z\n']]);
  assert.deepEqual(call.diffSections('diff --git a/q b/q\n--- a/q\n+++ b/q\n+1\n').map((x) => [x.name, x.text]), [['q', 'diff --git a/q b/q\n--- a/q\n+++ b/q\n+1\n']], 'a line before the first header belongs to it');
  assert.deepEqual(call.diffSections('@@ -1 +1 @@\n-a\n+b\n').map((x) => x.name), [''], 'no header: one section nobody claims');
  assert.equal(call.sameFile('C:\\code\\acme-web\\src\\Auth\\a.ts', 'src/auth/a.ts'), true, 'absolute against relative, either slash, either case');
  assert.equal(call.sameFile('src/a.ts', 'src/a.ts'), true);
  assert.equal(call.sameFile('src/ba.ts', 'a.ts'), false, 'a whole name, after a folder');
  assert.equal(call.sameFile('src/a.ts', ''), false);
});

test('a tool map\'s label names the call, as data in the language shown; else its class does (§1.6 `label`, §8.5)', () => {
  const label = { data: { 'zh-CN': '部署预览环境', en: 'Deploy a preview' } };
  const a = A('other', {}, { label });
  assert.equal(toolLabel(call.knownAction(a)), label);
  assert.deepEqual([regLabel(label, 'zh-CN'), regLabel(label, 'en')], [{ data: '部署预览环境' }, { data: 'Deploy a preview' }]);
  assert.deepEqual(regLabel({ data: { en: 'Only English' } }, 'zh-CN'), { data: 'Only English' }, 'a language the map lacks: English');
  // a step's row, a card's head and the working line take it (src/views/Controls.tsx ToolLook, useCallName; Approval.tsx CardHead)
  const controls = src('views/Controls.tsx');
  assert.match(controls, /const raw = !action \|\| \(action\.class === 'other' && !action\.label\);/, 'other without a label: the raw tool name');
  assert.match(controls, /if \(!a \|\| \(a\.class === 'other' && !a\.label\)\) return raw;/);
  assert.match(src('views/Approval.tsx'), /const reg = a\?\.label \? regLabel\(a\.label, locale\) : null;/);
  // the app's own tools by their names, whatever a runtime calls them (mcp__ade__run_check, ade_run_check)
  for (const id of APP_TOOL_IDS) for (const lang of IDS) assert.ok(CATALOGS[lang].has(`app_tool.${id}`), `${lang} app_tool.${id}`);
  assert.equal(i18n['zh-CN'].t(toolLabel({ class: 'app_tool', facets: { id: 'run_check' } }).k), '检查');
  assert.equal(i18n.en.t(toolLabel({ class: 'app_tool', facets: { id: 'submit_change' } }).k), 'Submit change');
});

test('a class the window does not know is other: its card shows every field, its step the raw tool name (§8.1)', () => {
  for (const cls of ['teleport', 'constructor', '__proto__', 'READ', '']) {
    const k = call.knownAction(A(cls, { paths: ['a'] }));
    assert.equal(k.class, 'other', cls);
    assert.deepEqual(toolLabel(k), { k: 'action.other.label' });
    assert.equal(call.classOf(A(cls, {})), 'other');
    const parts = describeCall({ path: 'a', mode: 'x' }, { action: A(cls, { paths: ['a'], targets: [T('a')] }) });
    assert.deepEqual(parts.map((p) => [p.kind, p.key]), [['field', 'path'], ['field', 'mode']], `${cls}: every field, as its own`);
  }
  assert.equal(call.classOf(null), 'other', 'a call without the core\'s action');
  // the look of every class has an icon, and one the window does not know is drawn as other's
  const controls = src('views/Controls.tsx');
  for (const cls of call.ACTION_CLASSES) assert.match(controls, new RegExp(`^  ${cls}: \\{ icon: [A-Za-z]+, kind: '[a-z]+' \\},$`, 'm'), cls);
  assert.match(controls, /const base = CLASS_LOOK\[a\?\.class \?\? 'other'\];/);
});

test('the core\'s own actions (tests/fixtures/tool-maps-mirror.json, MR.4): every one draws a card, every input key in exactly one part, every part named', () => {
  const mirror = JSON.parse(fs.readFileSync(new URL('./fixtures/tool-maps-mirror.json', import.meta.url), 'utf8'));
  assert.ok(mirror.cases.length >= 30, `the mirror was read (${mirror.cases.length} cases)`);
  const seen = new Set();
  for (const c of mirror.cases) {
    const what = `${c.runtime} ${c.call.tool} ${JSON.stringify(c.call.input).slice(0, 60)}`;
    seen.add(call.actionClass(c.action.class));
    assert.equal(c.action.class, call.actionClass(c.action.class), `${what}: a class the window knows`);
    assert.match(c.map, /^[a-z0-9-]+@[0-9a-f]{12}$/, what);
    const parts = describeCall(c.call.input, { action: c.action });
    const input = c.call.input && typeof c.call.input === 'object' && !Array.isArray(c.call.input) ? c.call.input : null;
    if (input) {
      const counts = keyCounts(parts);
      assert.deepEqual([...counts.keys()].sort(), Object.keys(input).sort(), `${what}: every key`);
      for (const [key, n] of counts) assert.equal(n, 1, `${what}: ${key} once`);
      // a key the map does not list stands for no facet's part, and is marked where the class reads facets
      for (const key of c.action.unrecognized) {
        const part = flatParts(parts).find((x) => x.keys.includes(key));
        assert.ok(part && !part.key.startsWith('@'), `${what}: ${key} is a field of its own`);
        if (!call.UNMARKED_CLASSES.includes(call.actionClass(c.action.class)) && part.kind !== 'said') assert.equal(part.mark, true, `${what}: ${key} is marked`);
      }
    } else assert.deepEqual(parts.map((x) => x.key), ['(input)'], `${what}: shown whole`);
    for (const id of IDS) for (const x of flatParts(parts)) if (x.kind !== 'target') assert.ok(say(id, x.label).length > 0, `${id} ${what} ${x.key}`);
    // the head: the class's verb, or the map's own label in both languages
    if (c.action.label) for (const id of IDS) assert.ok(regLabel(c.action.label, id).data.length > 0, what);
    for (const id of IDS) assert.ok(CATALOGS[id].has(classVerb(call.actionClass(c.action.class))), what);
  }
  assert.deepEqual([...seen].sort(), [...call.ACTION_CLASSES].sort(), 'the mirror holds every class');
});

test('the raw call: the tool name, the input as formatted JSON, the map and the hints; folded, and Allow never waits for it (§8.5 「原始调用」)', () => {
  const r = call.rawCall('Edit', { file_path: 'x.ts', old_string: 'a' }, 'claude-code@3f2a9c1b0d4e', { kind: 'edit', title: 'Edit x.ts' });
  assert.deepEqual(r, { tool: 'Edit', input: '{\n  "file_path": "x.ts",\n  "old_string": "a"\n}', map: 'claude-code@3f2a9c1b0d4e', hints: '{\n  "kind": "edit",\n  "title": "Edit x.ts"\n}' });
  assert.deepEqual(call.rawCall('ls', null, undefined, null), { tool: 'ls', input: 'null', map: null, hints: null });
  for (const lang of IDS) for (const k of ['approval.raw.title', 'approval.raw.tool', 'approval.raw.input', 'approval.raw.hints']) assert.ok(CATALOGS[lang].has(k), `${lang} ${k}`);
  assert.equal(i18n.en.t('approval.raw.map', { map: 'pi@8b10c4e2f7a1' }), 'Classified by pi@8b10c4e2f7a1');
  assert.equal(i18n['zh-CN'].t('approval.raw.map', { map: 'pi@8b10c4e2f7a1' }), '分类依据：pi@8b10c4e2f7a1');
  const card = src('views/Approval.tsx');
  const fold = card.slice(card.indexOf('function RawFold('), card.indexOf('function Part('));
  assert.match(fold, /const \[open, setOpen\] = useState\(false\);/, 'folded by default');
  assert.match(fold, /aria-expanded=\{open\}/);
  assert.match(fold, /reveal\(raw\.input\)\[0\]/, 'the input\'s hidden characters marked');
  assert.match(fold, /<Plain className="axn-raw-tool mono" text=\{raw\.tool\} \/>/, 'the tool name, in mono, as data');
  assert.doesNotMatch(fold, /setOpen\(\(o\)|onOpen\(/, 'opening it opens no part: 允许 does not wait for it');
  assert.doesNotMatch(card, /dangerouslySetInnerHTML/);
  // the runtime chip: the runtime's name and the raw tool name, its accessible name from the catalog
  assert.equal(i18n.en.t('approval.runtime_chip', { runtime: 'pi', tool: 'bash' }), 'pi · bash');
  assert.match(src('views/Controls.tsx'), /aria-label=\{t\('approval\.runtime_chip', \{ runtime: name, tool \}\)\}/);
});

test('steps by class: the target a step names, the mark of a call that ran without asking, the core\'s note of a coverage violation (§8.5, §2.3)', () => {
  const st = (cls, facets, input = {}, target = '') => call.stepTargetOf(call.knownAction(A(cls, facets, { target })), input, W);
  assert.equal(st('read', {}, {}, `${W}\\src\\auth\\a.ts`), 'src\\auth\\a.ts', 'a path relative to the worktree');
  assert.equal(st('edit', {}, {}, `${W}/src/a.ts (+2)`), 'src\\a.ts (+2)');
  assert.equal(st('run_command', {}, {}, `${W}\\node_modules\\.bin\\tsc`), `${W}\\node_modules\\.bin\\tsc`, 'a command as it is');
  assert.equal(st('read', {}, {}, 'D:\\other\\b.ts'), 'D:\\other\\b.ts');
  assert.equal(st('plan', { entries: [{ status: 'completed' }, { status: 'done' }, { status: 'pending' }] }), '2/3 项完成');
  assert.equal(st('app_tool', { id: 'run_check' }, { check: 'typecheck' }), 'typecheck');
  assert.equal(st('app_tool', { id: 'view_changes' }, { since: 'stage' }), '这一步的改动');
  assert.equal(st('app_tool', { id: 'submit_change' }, { summary: 'fix' }), 'fix');
  assert.equal(st('app_tool', { id: 'constructor' }, { x: 'first' }), 'first', 'an id the app does not have: its first field');
  assert.equal(st('spawn_agent', { prompt: 'p' }, { description: 'd' }), 'd');
  assert.equal(call.stepTargetOf(null, { description: 'says', cmd: 'does' }, W), 'does', 'no action: the first field that is not the model\'s description');
  // a step that ran without a request: marked and outlined; the mark's words from the catalog
  const task = src('views/Task.tsx');
  assert.match(task, /\{step\.observed && <ObservedMark \/>\}/);
  assert.match(task, /className=\{`step-row \$\{step\.observed \? 'axn-observed-row' : ''\}`\}/);
  for (const lang of IDS) for (const k of ['action.observed', 'action.observed.tip']) assert.ok(CATALOGS[lang].has(k), `${lang} ${k}`);
  assert.equal(i18n['zh-CN'].t('action.observed'), '未经询问');
  // the core's note of a coverage violation names the runtime and the class by their names (Appendix A)
  assert.match(task, /return <CoreNote msg=\{named\(it\.msg\)\} tone=\{it\.tone\} op=\{it\.op\} \/>;/);
  const m = { code: 'runtime.coverage_violation', args: { runtime: 'Claude Agent', class: i18n.en.t('action.write.label') } };
  assert.equal(i18n.en.msg(m), 'Claude Agent ran a "Write" call without asking, though it should have asked; it was recorded');
  assert.equal(i18n['zh-CN'].msg({ ...m, args: { runtime: 'Claude Agent', class: i18n['zh-CN'].t('action.write.label') } }), 'Claude Agent 没有先问就运行了一个「写入」调用，而它本应先问；已记录');
  // the core's new reasons on a card read from the catalog (Appendix A), a list of keys joined in the language's way
  assert.equal(i18n.en.msg('policy.ask.unrecognized {"tool":"bash","keys":["env","cwd"]}'), 'bash carries fields the app does not know: env, cwd');
  assert.equal(i18n.en.msg('policy.ask.other {"tool":"deploy","runtime":"acme-agent"}'), "acme-agent's tool deploy is not classified; you decide");
  // a step's working line and summary name it by its class (Task.tsx useStepName), and a finished step of a class that can
  // change files refreshes the changes tab
  assert.match(task, /const writes = task\.stepOrder\.filter\(\(id\) => CHANGE_CLASSES\.includes\(classOf\(task\.steps\[id\]\?\.action\)\) && task\.steps\[id\]\?\.endedAt\)\.length;/);
  assert.deepEqual(call.CHANGE_CLASSES, ['write', 'edit', 'run_command', 'other']);
  assert.equal(toolTarget(call.knownAction(A('ask_user', { questions: [1, 2, 3] }))).p.n, 3);
});
