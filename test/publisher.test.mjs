import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile as readFs } from 'node:fs/promises';
import { parseProgram } from '../src/parser.mjs';
import { compileProgram } from '../src/compiler.mjs';
import { publishCompiled, seedLedgerFromScenario } from '../src/publisher.mjs';
import { Ledger } from '../src/ledger.mjs';

async function scenario() {
  return JSON.parse(await readFs('fixtures/scenario.json', 'utf8'));
}

async function withLedger(run) {
  const dir = await mkdtemp(join(tmpdir(), 'wire-ledger-'));
  try {
    const ledger = await Ledger.open(join(dir, 'ledger.jsonl'));
    await run(ledger, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('小屏注释超宽且不能换版：held 并保留证据范围，不裁切引注', async () => {
  const data = await scenario();
  const longCredit = '西站转述，来源为东站记录；原话：会场外排长队，引述关系完整保留';
  const ast = parseProgram(`
segment lead requires A B
  quote A
  quote B
end
bundle lead with credit "${longCredit}", lead
publish lead to web, mini
`);
  await withLedger(async (ledger) => {
    const compiled = compileProgram(ast, data);
    assert.equal(compiled.ok, true);
    const receipts = await publishCompiled(compiled, { ledger });
    const mini = receipts.find((r) => r.platform === 'mini');
    const web = receipts.find((r) => r.platform === 'web');
    assert.equal(mini.type, 'held');
    assert.equal(mini.reason, 'CREDIT_OVERFLOW_NO_PATCH');
    assert.ok(mini.creditWidth > mini.capacity);
    assert.ok(mini.evidence.length > 0); // 证据范围保留
    assert.equal(web.type, 'aired'); // 网页宽度 60 足够则正常发版
  });
});

test('各端状态独立：mini held 不影响 web，query 只回本端时间线', async () => {
  const data = await scenario();
  const ast = parseProgram(`
segment lead requires A B
  quote A
end
bundle lead with credit "一段非常非常非常非常非常非常非常非常长的注释文字用于撑爆小屏幕宽度限制", lead
publish lead to web, mini
`);
  await withLedger(async (ledger) => {
    const compiled = compileProgram(ast, data);
    await publishCompiled(compiled, { ledger });
    assert.equal(ledger.latest('lead', 'mini').type, 'held');
    assert.equal(ledger.latest('lead', 'web').type, 'aired');
    assert.equal(ledger.history('lead', 'mini').every((e) => e.platform === 'mini'), true);
  });
});

test('修订已采用稿件后发 correction 并链回原回执', async () => {
  const data = await scenario();
  const first = parseProgram(`
segment lead requires A
  quote A
end
bundle lead with credit "东站现场", lead
publish lead to web
`);
  await withLedger(async (ledger) => {
    const c1 = compileProgram(first, data);
    const r1 = await publishCompiled(c1, { ledger });
    assert.equal(r1[0].type, 'aired');

    const second = parseProgram(`
revise A to quoted
segment lead requires A
  quote A
end
bundle lead with credit "东站材料已下调为转述", lead
publish lead to web
`);
    const c2 = compileProgram(second, data);
    const r2 = await publishCompiled(c2, { ledger });
    assert.equal(r2[0].type, 'correction');
    assert.equal(r2[0].replacedReceiptSeq, r1[0].seq);
    assert.equal(r2[0].level, 'quoted');
    // 历史回执不被改写
    const history = ledger.history('lead', 'web');
    assert.equal(history[0].level, 'observed');
    assert.equal(history.length, 2);
  });
});

test('平台具备换版能力时超宽发布为 correction/aired 且注释完整', async () => {
  const data = await scenario();
  const ast = parseProgram(`
platform mini credit 60 patch on
segment lead requires A
  quote A
end
bundle lead with credit "一段非常非常非常非常非常非常非常非常长的注释文字用于撑爆小屏幕宽度限制", lead
publish lead to mini
`);
  await withLedger(async (ledger) => {
    const compiled = compileProgram(ast, data);
    const receipts = await publishCompiled(compiled, { ledger });
    assert.equal(receipts[0].type, 'aired');
    assert.match(receipts[0].creditText, /现场观察/);
  });
});

test('交接 issued 记录可种入账本，query 覆盖演练前已发稿', async () => {
  const data = await scenario();
  const ast = parseProgram(`
segment lead requires A B
  quote A
end
bundle lead with credit "注释", lead
publish lead to web
`);
  await withLedger(async (ledger) => {
    const compiled = compileProgram(ast, data);
    await seedLedgerFromScenario(data, ledger, { registry: compiled.registry, bundles: compiled.bundles });
    const lead = ledger.history('lead', 'web');
    assert.ok(lead.some((e) => e.seed && e.type === 'aired'));
    const second = ledger.history('second', 'mini');
    assert.ok(second.some((e) => e.seed && e.type === 'held'));
  });
});

test('独立稿单独发出，不并入既有稿件担保', async () => {
  const data = await scenario();
  const ast = parseProgram(`
segment brief requires E
  quote E
end
bundle brief with credit "北站现场", brief
publish brief to web independent
`);
  await withLedger(async (ledger) => {
    const compiled = compileProgram(ast, data);
    const receipts = await publishCompiled(compiled, { ledger });
    assert.equal(receipts[0].independent, true);
    assert.equal(receipts[0].level, 'observed');
  });
});

test('问题稿件只阻断自身，同一程序里的合规稿件照常发布', async () => {
  const data = await scenario();
  const ast = parseProgram(`
segment good requires A
  quote A
end
segment bad requires C D
  quote C
end
bundle good with credit "合规稿", good
bundle bad with credit "环形互证稿", bad
publish good to web
publish bad to web
`);
  await withLedger(async (ledger) => {
    const compiled = compileProgram(ast, data);
    assert.equal(compiled.ok, false);
    const receipts = await publishCompiled(compiled, { ledger });
    assert.equal(receipts.find((r) => r.bundle === 'good').type, 'aired');
    const bad = receipts.find((r) => r.bundle === 'bad');
    assert.equal(bad.type, 'blocked');
    assert.equal(bad.reason, 'COMPILE_ERROR');
  });
});
