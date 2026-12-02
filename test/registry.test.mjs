import test from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../src/registry.mjs';
import { LEVELS } from '../src/levels.mjs';

function reg() {
  const r = new Registry();
  r.register({ id: 'A', site: 'east', status: 'observed' });
  r.register({ id: 'B', site: 'west', status: 'quoted', ref: 'A' });
  r.register({ id: 'C', site: 'west', status: 'pending', ref: 'D' });
  r.register({ id: 'D', site: 'west', status: 'quoted', ref: 'C' });
  r.register({ id: 'Q', site: 'north', status: 'quoted' }); // 无上游
  return r;
}

test('转述链有效级别上溯到原始出处', () => {
  const r = reg();
  assert.equal(r.effectiveLevel('A').rank, LEVELS.observed);
  assert.equal(r.effectiveLevel('B').rank, LEVELS.quoted);
});

test('无原始出处的环形转述判 pending 且给出环', () => {
  const r = reg();
  const level = r.effectiveLevel('C');
  assert.equal(level.rank, LEVELS.pending);
  assert.equal(level.reason, 'cycle-no-root');
  assert.deepEqual(level.cycle, ['C', 'D', 'C']);
});

test('悬空转述链降 pending；无上游的转述保留 quoted 并由编译器告警', () => {
  const r = reg();
  r.register({ id: 'X', site: 'x', status: 'quoted', ref: 'GONE' });
  assert.equal(r.effectiveLevel('X').reason, 'dangling');
  assert.equal(r.effectiveLevel('X').rank, LEVELS.pending);
  assert.equal(r.effectiveLevel('Q').reason, 'quoted-no-ref');
  assert.equal(r.effectiveLevel('Q').rank, LEVELS.quoted);
});

test('跨站同号材料未登记 same-as 时冲突，登记后共享原件', () => {
  const r = reg();
  assert.throws(() => r.register({ id: 'A', site: 'west', status: 'observed' }), (err) => err.code === 'SITE_CONFLICT');
  r.register({ id: 'A2', site: 'west', status: 'observed' });
  assert.equal(r.sameOriginal('A', 'A2'), false);
  r.linkSameOriginal('A2', 'A');
  assert.equal(r.sameOriginal('A', 'A2'), true);
});

test('时间窗登记与覆盖判断', () => {
  const r = new Registry();
  r.register({ id: 'F', site: 'south', status: 'observed', windows: ['t1..t3'] });
  assert.equal(r.covers('F', 't2'), true);
  assert.equal(r.covers('F', 't9'), false);
  assert.throws(() => r.register({ id: 'G', site: 's', status: 'observed', windows: ['bad'] }), (err) => err.code === 'BAD_WINDOW');
});

test('修订改变来源状态，出处链留痕且标注环', () => {
  const r = reg();
  const change = r.revise('A', 'quoted');
  assert.deepEqual(change, { id: 'A', before: 'observed', after: 'quoted' });
  const chain = r.provenanceChain('C');
  assert.ok(chain.some((node) => node.cycle));
});
