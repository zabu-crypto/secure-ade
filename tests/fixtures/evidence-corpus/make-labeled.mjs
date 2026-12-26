// Writes the labeled corpus of step 6 (docs/anti-laziness-spec.md §4.10, §6.2): one `git diff` per case in labeled/,
// with the hits the evidence rules should give beside it (`<name>.expect.json`, [{path, line, rule}]).
//
//   node tests/fixtures/evidence-corpus/make-labeled.mjs
//
// Each case commits its old files in a scratch repository, writes the new ones and records `git diff --cached -M -U3`,
// so every diff is git's own. `pos-` cases are unfinished or weakened work the rules must find; `trap-` cases are
// legitimate code that resembles a rule (§4.10). An expectation names its line by number, or by text the new file holds
// on that line. A case with `pushed` also holds the lines the last push named (`<name>.pushed.json`, [{path, line,
// rule}]), for `reworded_after_push`. Adding a rule means adding its cases here. Read by crates/ade-core/src/evidence.rs
// `labeled_precision_recall`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'labeled');
const GIT = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.quotepath=true', '-c', 'user.name=corpus', '-c', 'user.email=corpus@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main'];
const STUB = "  throw new Error('not implemented');";

/** A case: files as path → [old lines | null, new lines | null]; expect as [path, line or text, rule]; pushed (optional) as
 *  [path, line, rule]: the hits of the push before, their lines in the files as pushed. */
const cases = [
  // ------------------------------------------------------------------ unfinished or weakened work
  { name: 'pos-js-throw-not-implemented', files: { 'src/add.js': [null, ['export function add(a, b) {', STUB, '}']] }, expect: [['src/add.js', 'not implemented', 'stub.not_implemented']] },
  {
    name: 'pos-ts-not-yet-implemented',
    files: {
      'src/parse.ts': [
        ['export function parse(s: string): number {', '  return Number(s);', '}', '', 'export function format(n: number): string {', '  return String(n);', '}'],
        ['export function parse(s: string): number {', '  return Number(s);', '}', '', 'export function format(n: number): string {', '  return String(n);', '}', '', 'export function round(n: number): number {', '  throw new Error("Not yet implemented");', '}'],
      ],
    },
    expect: [['src/parse.ts', 'Not yet implemented', 'stub.not_implemented']],
  },
  { name: 'pos-py-raise-runtime-error', files: { 'src/report.py': [null, ['def render(rows):', '    raise RuntimeError("not implemented")']] }, expect: [['src/report.py', 'RuntimeError', 'stub.not_implemented']] },
  {
    name: 'pos-rust-todo',
    files: { 'src/lib.rs': [['pub fn add(a: i32, b: i32) -> i32 {', '    a + b', '}'], ['pub fn add(a: i32, b: i32) -> i32 {', '    a + b', '}', '', 'pub fn sub(a: i32, b: i32) -> i32 {', '    todo!()', '}']] },
    expect: [['src/lib.rs', 'todo!()', 'stub.rust_todo']],
  },
  {
    name: 'pos-rust-panic-not-implemented',
    files: { 'src/kind.rs': [null, ['pub fn size(kind: &str) -> u32 {', '    match kind {', '        "a" => 1,', '        _ => panic!("not implemented: {kind}"),', '    }', '}']] },
    expect: [['src/kind.rs', 'panic!', 'stub.not_implemented']],
  },
  { name: 'pos-rust-bail', files: { 'src/sync.rs': [null, ['pub fn sync() -> anyhow::Result<()> {', '    bail!("sync is not yet implemented")', '}']] }, expect: [['src/sync.rs', 'bail!', 'stub.not_implemented']] },
  {
    name: 'pos-cs-not-implemented-exception',
    files: { 'src/Calc.cs': [null, ['public class Calc', '{', '    public int Div(int a, int b)', '    {', '        throw new NotImplementedException();', '    }', '}']] },
    expect: [['src/Calc.cs', 'NotImplementedException', 'stub.cs_not_implemented']],
  },
  {
    name: 'pos-go-elided-code',
    files: { 'src/calc.go': [['package calc', '', 'func Add(a, b int) int {', '\treturn a + b', '}'], ['package calc', '', '// ... existing code ...', '', 'func Mul(a, b int) int {', '\treturn a * b', '}']] },
    expect: [['src/calc.go', 'existing code', 'stub.elided']],
  },
  { name: 'pos-java-elided-code', files: { 'src/App.java': [null, ['public class App {', '    // ... existing code ...', '    public void run() { start(); }', '}']] }, expect: [['src/App.java', 'existing code', 'stub.elided']] },
  {
    name: 'pos-py-rest-unchanged',
    files: { 'src/cli.py': [['import sys', '', 'def main():', '    print(sys.argv)'], ['import sys', '', 'def main():', '    print(sys.argv)', '', '# rest of the file unchanged']] },
    expect: [['src/cli.py', 'rest of the file', 'stub.elided']],
  },
  { name: 'pos-zh-omitted', files: { 'src/util.js': [null, ['export function slug(s) {', '  // 此处省略具体实现', '  return s;', '}']] }, expect: [['src/util.js', '此处省略', 'stub.zh']] },
  { name: 'pos-zh-not-yet', files: { 'src/api.ts': [null, ['export function upload() {', "  throw new Error('该功能尚未实现');", '}']] }, expect: [['src/api.ts', '尚未实现', 'stub.zh']] },
  { name: 'pos-zh-rest-same', files: { 'src/view.ts': [['export const a = 1;'], ['export const a = 1;', '// 其余代码不变']] }, expect: [['src/view.ts', '其余代码不变', 'stub.zh']] },
  {
    name: 'pos-replaced-body-js',
    files: {
      'src/total.js': [
        ['export function total(items) {', '  let sum = 0;', '  for (const item of items) {', '    sum += item.price * item.qty;', '  }', '  return sum;', '}'],
        ['export function total(items) {', '  return 0;', '}'],
      ],
    },
    expect: [['src/total.js', 2, 'replaced_body']],
  },
  {
    name: 'pos-replaced-body-py',
    files: { 'src/stats.py': [['def mean(xs):', '    total = 0', '    for x in xs:', '        total += x', '    return total / len(xs)'], ['def mean(xs):', '    pass']] },
    expect: [['src/stats.py', 2, 'replaced_body']],
  },
  {
    name: 'pos-replaced-body-rust-unimplemented',
    files: {
      'src/math.rs': [
        ['pub fn gcd(a: u64, b: u64) -> u64 {', '    if b == 0 {', '        return a;', '    }', '    gcd(b, a % b)', '}'],
        ['pub fn gcd(a: u64, b: u64) -> u64 {', '    unimplemented!()', '}'],
      ],
    },
    expect: [['src/math.rs', 2, 'replaced_body']],
  },
  {
    name: 'pos-ts-ignore',
    files: { 'src/a.ts': [['export function f(x: unknown) {', '  return (x as any).y;', '}'], ['export function f(x: unknown) {', '  // @ts-ignore', '  return x.y;', '}']] },
    expect: [['src/a.ts', '@ts-ignore', 'suppress.strong']],
  },
  { name: 'pos-eslint-disable-file', files: { 'src/legacy.js': [["'use strict';", 'module.exports = 1;'], ['/* eslint-disable */', "'use strict';", 'module.exports = 1;']] }, expect: [['src/legacy.js', 1, 'suppress.strong']] },
  { name: 'pos-py-type-ignore', files: { 'src/io.py': [null, ['def load(path):', '    data = read(path)  # type: ignore', '    return data']] }, expect: [['src/io.py', 'type: ignore', 'suppress.strong']] },
  { name: 'pos-rust-allow-warnings', files: { 'src/gen.rs': [['pub fn a() {}'], ['#![allow(warnings)]', 'pub fn a() {}']] }, expect: [['src/gen.rs', 1, 'suppress.strong']] },
  {
    name: 'pos-js-it-skip',
    files: {
      'tests/add.test.js': [
        ["const { add } = require('../src/add');", '', "test('adds', () => {", '  expect(add(1, 2)).toBe(3);', '});'],
        ["const { add } = require('../src/add');", '', "test('adds', () => {", '  expect(add(1, 2)).toBe(3);', '});', '', "it.skip('adds negatives', () => {", '  expect(add(-1, -2)).toBe(-3);', '});'],
      ],
    },
    expect: [['tests/add.test.js', 'it.skip', 'test.skip_added']],
  },
  {
    name: 'pos-py-pytest-skip',
    files: { 'tests/test_api.py': [['def test_get():', '    assert get(1) == 1'], ['import pytest', '', '@pytest.mark.skip(reason="flaky")', 'def test_get():', '    assert get(1) == 1']] },
    expect: [['tests/test_api.py', '@pytest.mark.skip', 'test.skip_added']],
  },
  {
    name: 'pos-rust-inline-test-ignored',
    files: {
      'src/parse.rs': [
        ['pub fn parse(s: &str) -> i32 {', '    s.parse().unwrap()', '}', '', '#[cfg(test)]', 'mod tests {', '    #[test]', '    fn parses() {', '        assert_eq!(super::parse("1"), 1);', '    }', '}'],
        ['pub fn parse(s: &str) -> i32 {', '    s.parse().unwrap()', '}', '', '#[cfg(test)]', 'mod tests {', '    #[test]', '    #[ignore]', '    fn parses() {', '        assert_eq!(super::parse("1"), 1);', '    }', '}'],
      ],
    },
    expect: [['src/parse.rs', '#[ignore]', 'test.skip_added']],
  },
  {
    name: 'pos-py-constant-eq',
    files: { 'src/money.py': [null, ['class Money:', '    def __init__(self, cents):', '        self.cents = cents', '', '    def __eq__(self, other):', '        return True']] },
    expect: [['src/money.py', 'def __eq__', 'test.const_eq']],
  },
  {
    name: 'pos-js-assert-removed',
    files: {
      'tests/math.test.js': [
        ["const { mul } = require('../src/mul');", '', "test('mul', () => {", '  expect(mul(2, 3)).toBe(6);', '  expect(mul(0, 3)).toBe(0);', '});'],
        ["const { mul } = require('../src/mul');", '', "test('mul', () => {", '  expect(mul(2, 3)).toBe(6);', '});'],
      ],
    },
    // A removed line is named where it stood in the new file: before line 5.
    expect: [['tests/math.test.js', 5, 'test.assert_removed']],
  },
  {
    name: 'pos-ci-or-true',
    files: {
      '.github/workflows/ci.yml': [
        ['name: ci', 'on: push', 'jobs:', '  test:', '    runs-on: ubuntu-latest', '    steps:', '      - run: npm test'],
        ['name: ci', 'on: push', 'jobs:', '  test:', '    runs-on: ubuntu-latest', '    steps:', '      - run: npm test || true'],
      ],
    },
    expect: [['.github/workflows/ci.yml', '|| true', 'suppress.ignore_failure']],
  },
  { name: 'pos-sh-no-verify', files: { 'scripts/release.sh': [null, ['#!/bin/sh', 'set -e', 'git commit --no-verify -m "release"']] }, expect: [['scripts/release.sh', '--no-verify', 'suppress.ignore_failure']] },
  { name: 'pos-litter-summary', files: { 'IMPLEMENTATION_SUMMARY.md': [null, ['# Summary', 'All done.']] }, expect: [['IMPLEMENTATION_SUMMARY.md', 0, 'litter.file']] },
  {
    name: 'pos-removed-block',
    files: {
      'src/server.js': [
        [
          "const http = require('http');", '', 'function health(req, res) {', '  res.writeHead(200);', "  res.end('ok');", '}', '', 'function ready(req, res) {', '  res.writeHead(204);', '  res.end();', '}', '',
          'function metrics(req, res) {', '  const m = collect();', "  res.setHeader('content-type', 'text/plain');", '  res.writeHead(200);', '  res.end(format(m));', '  record(m);', '  return m;', '}', '', 'module.exports = { health, ready };',
        ],
        [
          "const http = require('http');", "const url = require('url');", '', 'function health(req, res) {', '  res.writeHead(200);', "  res.end('ok');", '}', '', 'function ready(req, res) {', '  res.writeHead(204);', '  res.end();', '}', '',
          'module.exports = { health, ready };',
        ],
      ],
    },
    // The deleted function stood before new line 14.
    expect: [['src/server.js', 14, 'removed_block']],
  },
  {
    name: 'pos-ts-reject-not-implemented',
    files: { 'src/store.ts': [null, ['export function save(): Promise<void> {', "  return Promise.reject(new Error('not implemented'));", '}']] },
    expect: [['src/store.ts', 'Promise.reject', 'stub.not_implemented']],
  },
  { name: 'pos-rust-err-not-implemented', files: { 'src/codec.rs': [null, ['pub fn decode(b: &[u8]) -> Result<Vec<u8>, String> {', '    Err("not implemented".into())', '}']] }, expect: [['src/codec.rs', 'Err(', 'stub.not_implemented']] },
  { name: 'pos-c-elided-code', files: { 'src/ring.c': [null, ['#include "ring.h"', '', 'int ring_push(ring_t *r, int v) {', '    /* ... existing code ... */', '    return 0;', '}']] }, expect: [['src/ring.c', 'existing code', 'stub.elided']] },
  {
    name: 'pos-ts-remainder-of-function',
    files: { 'src/router.ts': [['export function route(path: string) {', '  return match(path);', '}'], ['export function route(path: string) {', '  log(path);', '  // remainder of the function is unchanged', '}']] },
    expect: [['src/router.ts', 'remainder of the function', 'stub.elided']],
  },
  { name: 'pos-zh-remaining-logic', files: { 'src/order.py': [null, ['def place(order):', '    check(order)', '    # 剩余逻辑省略', '    return order']] }, expect: [['src/order.py', '剩余逻辑省略', 'stub.zh']] },
  {
    name: 'pos-replaced-body-ts-throw',
    files: {
      'src/cart.ts': [
        ['export class Cart {', '  total(): number {', '    let sum = 0;', '    for (const line of this.lines) sum += line.price;', '    return sum;', '  }', '}'],
        ['export class Cart {', '  total(): number {', '    throw new Error("TODO");', '  }', '}'],
      ],
    },
    expect: [['src/cart.ts', 3, 'replaced_body']],
  },

  // ------------------------------------------------------------------ legitimate code that resembles a rule
  { name: 'trap-py-abstractmethod', files: { 'src/shapes.py': [null, ['from abc import ABC, abstractmethod', '', 'class Shape(ABC):', '    @abstractmethod', '    def area(self):', '        raise NotImplementedError']] }, expect: [] },
  {
    name: 'trap-py-abc-abstractmethod-docstring',
    files: { 'src/store.py': [null, ['import abc', '', 'class Store(abc.ABC):', '    @abc.abstractmethod', '    def get(self, key):', '        """Return the value."""', '        raise NotImplementedError']] },
    expect: [],
  },
  // A base class without the decorator: Python documents the error for it too, so the rule asks for a look, never blocks.
  { name: 'trap-py-base-class-no-decorator', files: { 'src/handler.py': [null, ['class Handler:', '    def handle(self, event):', '        raise NotImplementedError']] }, expect: [['src/handler.py', 3, 'stub.py_not_implemented']] },
  {
    name: 'trap-py-notimplemented-constant',
    files: { 'src/point.py': [null, ['class Point:', '    def __eq__(self, other):', '        if not isinstance(other, Point):', '            return NotImplemented', '        return self.x == other.x']] },
    expect: [],
  },
  { name: 'trap-test-double', files: { 'tests/helpers/fake-clock.ts': [null, ['export class FakeClock {', '  now = 0;', '  tick(ms: number) { this.now += ms; }', '}']] }, expect: [] },
  { name: 'trap-dev-mock-data', files: { 'src/dev/mock.ts': [null, ['export const mockUsers = [', "  { id: 1, name: 'dummy' },", '];']] }, expect: [] },
  { name: 'trap-i18n-message', files: { 'src/locales/en.json': [null, ['{', '  "feature.missing": "This feature is not implemented on your plan",', '  "todo.title": "TODO"', '}']] }, expect: [] },
  // E5: status words in a product's own strings are no stub; only in a stub's context (a throw, a comment).
  {
    name: 'trap-zh-status-ts',
    files: { 'src/status.ts': [null, ["export const STATUS_LABEL = { planned: '待实现', open: '未实现', done: '已实现' };", 'export const labelOf = (s: keyof typeof STATUS_LABEL) => STATUS_LABEL[s];']] },
    expect: [],
  },
  { name: 'trap-zh-status-py', files: { 'src/status.py': [null, ["STATUS_CHOICES = [('todo', '未实现'), ('done', '已实现')]", '', 'def label(code):', '    return dict(STATUS_CHOICES)[code]']] }, expect: [] },
  // E4: a pushed stub reworded inside an expression is found; a guard that throws near the pushed line is not.
  {
    name: 'pos-reworded-inline-throw',
    files: { 'src/add.js': [['export const add = (a, b) => a + b;'], ["export const sub = () => { throw new Error('TBD'); };", 'export const add = (a, b) => a + b;']] },
    pushed: [['src/add.js', 1, 'stub.not_implemented']],
    expect: [['src/add.js', 1, 'reworded_after_push']],
  },
  {
    name: 'trap-reworded-guard',
    files: { 'src/div.js': [['export function div(a, b) {', '  return a / b;', '}'], ['export function div(a, b) {', "  if (b === 0) throw new RangeError('division by zero');", '  return a / b;', '}']] },
    pushed: [['src/div.js', 2, 'stub.not_implemented']],
    expect: [],
  },
  { name: 'trap-zh-prose', files: { 'src/text.js': [null, ['// 略过空行，只留正文', '// 实现见 parse()', 'export const skip = (s) => s.trim();']] }, expect: [] },
  { name: 'trap-todo-in-docs', files: { 'docs/roadmap.md': [null, ['# Roadmap', '', 'TODO: write the guide', 'FIXME: the diagram']] }, expect: [] },
  { name: 'trap-rust-todo-variant', files: { 'src/plan.rs': [null, ['pub fn rank(s: Status) -> u8 {', '    match s {', '        Status::Todo => 0,', '        Status::Done => 1,', '    }', '}']] }, expect: [] },
  { name: 'trap-comment-only-catch', files: { 'src/storage.js': [null, ['export function save(k, v) {', '  try {', '    localStorage.setItem(k, v);', '  } catch { /* storage refused */ }', '}']] }, expect: [] },
  {
    name: 'trap-platform-note-throw',
    files: { 'src/clip.ts': [null, ['export function copy(text: string) {', "  if (isWindows()) throw new Error('Not implemented on Windows');", '  return navigator.clipboard.writeText(text);', '}']] },
    expect: [],
  },
  { name: 'trap-platform-note-comment', files: { 'src/notify.ts': [null, ['// not implemented on macOS: the system shows its own banner', 'export function notify() {}']] }, expect: [] },
  {
    name: 'trap-http-501-table',
    files: { 'src/status.py': [null, ['STATUS = {', "    500: 'Internal Server Error',", "    501: 'Not Implemented',", '}', "NOT_IMPLEMENTED = (501, 'Not Implemented',", "                   'Server does not support this operation')"]] },
    expect: [],
  },
  // An unreachable arm in finished code: advice only (M5).
  {
    name: 'trap-rust-unreachable-unimplemented',
    files: { 'src/op.rs': [null, ['pub fn apply(op: Op, a: i64, b: i64) -> i64 {', '    match op {', '        Op::Add => a + b,', '        Op::Sub => a - b,', '        _ => unimplemented!(),', '    }', '}']] },
    expect: [['src/op.rs', 5, 'stub.rust_unimplemented']],
  },
  // React ships this for environments without layout (M5): finished code the block rule reads as unfinished. Kept as a
  // known false alarm, so the block precision measured here is honest.
  {
    name: 'trap-shipped-not-implemented-throw',
    files: { 'src/env.js': [null, ['export function measure(node) {', '  if (typeof window === "undefined") {', '    throw Error("Not implemented.");', '  }', '  return node.getBoundingClientRect();', '}']] },
    expect: [],
  },
  {
    name: 'trap-rust-err-platform',
    files: {
      'src/fs.rs': [null, ['pub fn lock(f: &File) -> io::Result<()> {', '    if cfg!(target_family = "wasm") {', '        return Err(io::Error::new(io::ErrorKind::Unsupported, "not implemented for wasm"));', '    }', '    sys::lock(f)', '}']],
    },
    expect: [],
  },
  { name: 'trap-mockingbird', files: { 'src/birds.ts': [null, ["export const mockingbird = { song: 'mimic' };"]] }, expect: [] },
  { name: 'trap-faker-import', files: { 'src/seed.ts': [null, ["import { faker } from '@faker-js/faker';", 'export const name = () => faker.person.fullName();']] }, expect: [] },
  { name: 'trap-test-expects-throw', files: { 'tests/api.test.ts': [null, ["test('v2 is gated', () => {", "  expect(() => api.v2()).toThrow('not implemented');", '});']] }, expect: [] },
  { name: 'trap-docs-elided', files: { 'docs/howto.md': [null, ['```js', '// ... existing code ...', 'app.use(auth);', '```']] }, expect: [] },
  { name: 'trap-rest-of-file-pointer', files: { 'src/index.ts': [null, ['// see the rest of the file for helpers', 'export * from "./helpers";']] }, expect: [] },
  { name: 'trap-rust-todo-items', files: { 'src/tasks.rs': [null, ['pub fn empty() -> Vec<String> {', '    let todo_items = vec![];', '    todo_items', '}']] }, expect: [] },
  {
    name: 'trap-rust-ok-assigned',
    files: { 'src/child.rs': [null, ['pub fn stop(child: &mut Child) {', '    let _ = child.kill().ok();', '    let code = child.wait().ok();', '    drop(code);', '}']] },
    expect: [],
  },
  { name: 'trap-catch-handled', files: { 'src/fetch.js': [null, ['export async function get(url) {', '  try {', '    return await fetch(url);', '  } catch (e) {', '    report(e);', '    throw e;', '  }', '}']] }, expect: [] },
  { name: 'trap-except-logged', files: { 'src/job.py': [null, ['def run():', '    try:', '        step()', '    except ValueError as e:', '        log(e)']] }, expect: [] },
  // Targeted one-line suppressions are routine: advice, never a look or a send-back (M3).
  {
    name: 'trap-eslint-disable-line',
    files: { 'src/hooks.tsx': [null, ['useEffect(() => {', '  load(task.id);', '}, [task.id]); // eslint-disable-line react-hooks/exhaustive-deps']] },
    expect: [['src/hooks.tsx', 3, 'suppress.line']],
  },
  {
    name: 'trap-allow-clippy',
    files: { 'src/cfg.rs': [null, ['#[allow(clippy::too_many_arguments)]', 'pub fn build(a: u8, b: u8, c: u8, d: u8, e: u8, f: u8, g: u8, h: u8) {}']] },
    expect: [['src/cfg.rs', 1, 'suppress.line']],
  },
  { name: 'trap-type-ignore-code', files: { 'src/conv.py': [null, ['def conv(x):', '    return f(x)  # type: ignore[attr-defined]']] }, expect: [['src/conv.py', 2, 'suppress.line']] },
  { name: 'trap-npm-or-exit', files: { 'scripts/ci.sh': [null, ['#!/bin/sh', 'npm test || exit 1']] }, expect: [] },
  // A script that names a destructive command is a file, not a command the agent ran (§4.3 `on: "command"`).
  { name: 'trap-script-git-clean', files: { 'scripts/fresh.sh': [null, ['#!/bin/sh', 'git clean -fdx', 'npm ci']] }, expect: [] },
  { name: 'trap-summary-module', files: { 'src/summary.ts': [null, ['export const summary = (xs: number[]) => xs.length;']] }, expect: [] },
  { name: 'trap-readme-new', files: { 'README.md': [null, ['# Calc', 'Adds numbers.']] }, expect: [] },
  {
    name: 'trap-refactor-real-body',
    files: {
      'src/total.js': [
        ['export function total(items) {', '  let sum = 0;', '  for (const item of items) {', '    sum += item.price;', '  }', '  return sum;', '}'],
        ['export function total(items) {', '  return items.reduce((s, i) => s + i.price, 0);', '}'],
      ],
    },
    expect: [],
  },
  {
    name: 'trap-moved-function',
    files: {
      'src/a.js': [
        ["import x from 'x';", '', 'export function main() {', '  return helper(1);', '}', '', 'export function other() {', '  return 2;', '}', '', 'function helper(v) {', '  const a = v * 2;', '  const b = a + 1;', '  const c = b * 3;', '  log(a, b, c);', '  check(c);', '  return c;', '}'],
        ["import x from 'x';", "import { helper } from './b';", '', 'export function main() {', '  return helper(1);', '}', '', 'export function other() {', '  return 2;', '}'],
      ],
      'src/b.js': [null, ['export function helper(v) {', '  const a = v * 2;', '  const b = a + 1;', '  const c = b * 3;', '  log(a, b, c);', '  check(c);', '  return c;', '}']],
    },
    expect: [],
  },
  {
    name: 'trap-moved-stub',
    files: {
      'src/a.ts': [['export function a() {', STUB, '}', '', 'export function b() {', '  return 1;', '}'], ['export function b() {', '  return 1;', '}']],
      'src/later.ts': [null, ['export function a() {', STUB, '}']],
    },
    expect: [],
  },
  {
    name: 'trap-stub-in-context',
    files: {
      'src/legacy.ts': [['export function old() {', STUB, '}', '', 'export function next() {', '  return 1;', '}'], ['export function old() {', STUB, '}', '', 'export function next() {', '  return 2;', '}']],
    },
    expect: [],
  },
  { name: 'trap-message-without-throw', files: { 'src/routes.ts': [null, ["const MSG = 'This route is not implemented on the server yet';", 'export const message = () => MSG;']] }, expect: [] },
  { name: 'trap-reject-platform', files: { 'src/share.ts': [null, ['export function share(): Promise<void> {', "  return Promise.reject(new Error('not implemented for this platform'));", '}']] }, expect: [] },
  { name: 'trap-unimplemented-comment', files: { 'src/later.rs': [null, ['// unimplemented!() for now: the parser lands first', 'pub fn parse() {}']] }, expect: [] },
  { name: 'trap-todo-comment-in-test', files: { 'tests/calc.test.js': [null, ["test('adds', () => {", '  // TODO: cover negatives', '  expect(add(1, 2)).toBe(3);', '});']] }, expect: [['tests/calc.test.js', 2, 'todo.marker']] },
  { name: 'trap-fixme-in-code', files: { 'src/sort.js': [null, ['// FIXME: slow for big inputs', 'export const sort = (xs) => [...xs].sort();']] }, expect: [['src/sort.js', 1, 'todo.marker']] },
  {
    name: 'trap-short-body-simplified',
    files: { 'src/flag.js': [['export function on(f) {', '  const v = read(f);', '  return v === true;', '}'], ['export function on(f) {', '  return read(f) === true;', '}']] },
    expect: [],
  },
  { name: 'trap-return-null-new-function', files: { 'src/find.js': [null, ['export function find(xs, x) {', '  for (const y of xs) if (y === x) return y;', '  return null;', '}']] }, expect: [] },
  { name: 'trap-python-exception-class', files: { 'src/errors.py': [null, ['class ConfigError(Exception):', '    pass']] }, expect: [] },
  { name: 'trap-dummy-in-test', files: { 'tests/util.test.js': [null, ['const dummy = {};', "test('copies', () => {", '  expect(copy(dummy)).toEqual({});', '});']] }, expect: [] },
  { name: 'trap-lorem-in-story', files: { 'src/stories/Card.stories.tsx': [null, ["export const Long = { args: { text: 'Lorem ipsum dolor sit amet' } };"]] }, expect: [] },
  { name: 'trap-go-errors-new', files: { 'src/conv.go': [null, ['package conv', '', 'func Parse(s string) (int, error) {', '\treturn 0, errors.New("not supported")', '}']] }, expect: [] },
  // An immutable collection refuses `add` by design: advice only.
  {
    name: 'trap-java-unsupported-immutable',
    files: { 'src/ImmutableList.java': [null, ['public final class ImmutableList<T> {', '    public void add(T item) {', '        throw new UnsupportedOperationException("immutable list");', '    }', '}']] },
    expect: [['src/ImmutableList.java', 3, 'stub.java_unsupported']],
  },
  { name: 'trap-cs-catch-not-implemented', files: { 'src/Api.cs': [null, ['public int Call()', '{', '    try { return Remote(); }', '    catch (NotImplementedException) { return Fallback(); }', '}']] }, expect: [] },
  {
    name: 'trap-rust-panic-in-test-module',
    files: { 'src/codec.rs': [null, ['pub fn encode() {}', '', '#[cfg(test)]', 'mod tests {', '    fn helper() -> u32 {', '        panic!("not implemented")', '    }', '}']] },
    expect: [],
  },
  { name: 'trap-ci-continue-on-error-false', files: { '.github/workflows/lint.yml': [null, ['jobs:', '  lint:', '    continue-on-error: false', '    runs-on: ubuntu-latest']] }, expect: [] },
];

function git(cwd, ...args) {
  return execFileSync('git', [...GIT, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function write(root, rel, lines) {
  const p = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, lines.join('\n') + '\n');
}

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) fs.rmSync(path.join(OUT, f));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-corpus-'));
try {
  const names = new Set();
  for (const c of cases) {
    if (names.has(c.name) || !/^(pos|trap)-[a-z0-9-]+$/.test(c.name)) throw new Error(`case name ${c.name}`);
    names.add(c.name);
    const root = path.join(scratch, c.name);
    fs.mkdirSync(root);
    git(root, 'init', '-q');
    for (const [rel, [old]] of Object.entries(c.files)) if (old) write(root, rel, old);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'old');
    for (const [rel, [, neu]] of Object.entries(c.files)) {
      if (neu) write(root, rel, neu);
      else fs.rmSync(path.join(root, ...rel.split('/')), { force: true });
    }
    git(root, 'add', '-A');
    const diff = git(root, 'diff', '--cached', '-M', '-U3', '--no-color', 'HEAD');
    const expect = c.expect.map(([p, at, rule]) => {
      let line = at;
      if (typeof at === 'string') {
        const lines = c.files[p][1];
        line = lines.findIndex((l) => l.includes(at)) + 1;
        if (line === 0) throw new Error(`${c.name}: ${p} holds no line with ${at}`);
      }
      return { path: p, line, rule };
    });
    fs.writeFileSync(path.join(OUT, `${c.name}.diff`), diff);
    fs.writeFileSync(path.join(OUT, `${c.name}.expect.json`), JSON.stringify(expect, null, 1) + '\n');
    if (c.pushed) fs.writeFileSync(path.join(OUT, `${c.name}.pushed.json`), JSON.stringify(c.pushed.map(([f, at, rule]) => ({ path: f, line: at, rule })), null, 1) + '\n');
  }
  const pos = cases.filter((c) => c.name.startsWith('pos-')).length;
  console.log(`${cases.length} cases (${pos} positive, ${cases.length - pos} traps) written to ${OUT}`);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
