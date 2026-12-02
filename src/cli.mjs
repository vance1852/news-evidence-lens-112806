#!/usr/bin/env node
// 命令行入口：
//   node src/cli.mjs compile [program.dsl] [--bundle fixtures]
//   node src/cli.mjs run [program.dsl] [--ledger out/ledger.jsonl]
//   node src/cli.mjs query <bundle> [--platform web] [--ledger out/ledger.jsonl]

import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { readBundle } from '../bundle.mjs';
import { parseProgram } from './parser.mjs';
import { compileProgram } from './compiler.mjs';
import { publishCompiled, seedLedgerFromScenario } from './publisher.mjs';
import { Ledger } from './ledger.mjs';
import { levelName } from './levels.mjs';

const root = process.cwd();

async function load(programPath, bundleDir) {
  const bundle = await readBundle(bundleDir);
  const text = await readFile(programPath, 'utf8');
  const ast = parseProgram(text);
  const scenario = bundle.data;
  return { ast, scenario };
}

function printDiagnostics(compiled) {
  for (const d of compiled.diagnostics) {
    const prefix = d.severity === 'error' ? '错误' : '提示';
    console.log(`${prefix} [${d.code}] 第 ${d.line ?? '?'} 行：${d.message}`);
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      bundle: { type: 'string', default: 'fixtures' },
      ledger: { type: 'string', default: 'out/ledger.jsonl' },
      platform: { type: 'string' },
      seed: { type: 'boolean', default: true },
    },
  });
  const command = positionals[0];
  const programPath = resolve(root, positionals[1] ?? 'programs/round1.dsl');
  const bundleDir = resolve(root, values.bundle);
  const ledgerPath = resolve(root, values.ledger);

  if (command === 'compile') {
    const { ast, scenario } = await load(programPath, bundleDir);
    const compiled = compileProgram(ast, scenario);
    printDiagnostics(compiled);
    const summary = [...compiled.bundles.values()].map((b) => ({
      bundle: b.id, level: levelName(b.level), qualifier: b.qualifier,
      segments: b.segmentLevels.map((s) => `${s.id}=${levelName(s.rank)}`),
    }));
    console.log(JSON.stringify({ ok: compiled.ok, bundles: summary }, null, 2));
    process.exitCode = compiled.ok ? 0 : 1;
    return;
  }

  if (command === 'run') {
    const { ast, scenario } = await load(programPath, bundleDir);
    const compiled = compileProgram(ast, scenario);
    printDiagnostics(compiled);
    const ledger = await Ledger.open(ledgerPath);
    if (values.seed && !(await ledger.exists()) && compiled.bundles.size) {
      await seedLedgerFromScenario(scenario, ledger, {
        registry: compiled.registry, bundles: compiled.bundles,
      });
    }
    if (!compiled.ok) {
      console.log('部分稿件存在编译错误：问题稿件只发 blocked 回执并保留旧版，其余稿件继续发布。');
    }
    const receipts = await publishCompiled(compiled, { ledger });
    console.log(JSON.stringify(receipts.map((r) => ({
      seq: r.seq, type: r.type, bundle: r.bundle, platform: r.platform,
      level: r.level ?? null, creditWidth: r.creditWidth ?? null,
      capacity: r.capacity ?? null,
      replacedReceiptSeq: r.replacedReceiptSeq ?? null, reason: r.reason ?? null,
    })), null, 2));
    process.exitCode = compiled.ok ? 0 : 1;
    return;
  }

  if (command === 'query') {
    const bundleId = positionals[1];
    if (!bundleId) throw new Error('query 需要稿件编号');
    const ledger = await Ledger.open(ledgerPath);
    const history = ledger.history(bundleId, values.platform);
    console.log(JSON.stringify(history, null, 2));
    return;
  }

  console.log('用法: compile | run | query <bundle>');
  process.exitCode = 2;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
