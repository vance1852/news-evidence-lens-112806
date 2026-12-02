import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseProgram } from '../src/parser.mjs';
import { compileProgram } from '../src/compiler.mjs';
import { LEVELS } from '../src/levels.mjs';

async function scenario() {
  return JSON.parse(await readFile('fixtures/scenario.json', 'utf8'));
}

function codes(compiled) {
  return compiled.diagnostics.map((d) => d.code);
}

test('多出处不同级别取最弱并给出限定说法', async () => {
  const data = await scenario();
  const ast = parseProgram(`
segment lead requires A B
  quote A
  quote B
end
bundle lead with credit "注释", lead
publish lead to web
`);
  const compiled = compileProgram(ast, data);
  assert.equal(compiled.ok, true);
  const seg = compiled.segments.get('lead');
  assert.equal(seg.effectiveLevel, LEVELS.quoted);
  assert.equal(seg.qualifier, '据转述');
});

test('环形转述无原始出处被编译定位', async () => {
  const data = await scenario();
  const ast = parseProgram(`
segment second requires C D
  quote C
end
bundle second with credit "x", second
publish second to web
`);
  const compiled = compileProgram(ast, data);
  assert.ok(codes(compiled).includes('CIRCULAR_NO_ROOT'));
  assert.equal(compiled.ok, false);
});

test('使用范围扩大：转述被当现场观察且无补证时报错，有达标补证则放行', async () => {
  const data = await scenario();
  const bad = compileProgram(parseProgram(`
segment s requires B
  quote B
end
bundle s with credit "x", s
publish s to web
`), data);
  // B 的有效级别是 quoted；段落级别也是 quoted，不扩大。构造真正扩大的场景：
  // 段落只引 B，却通过补证声称 observed；补证来源若只是 quoted 则不达标。
  const weak = compileProgram(parseProgram(`
segment s requires B corroborate B
  quote B
end
bundle s with credit "x", s
publish s to web
`), data);
  assert.ok(codes(weak).includes('WEAK_CORROBORATION'));

  const strong = compileProgram(parseProgram(`
source F at south status observed
segment s requires B corroborate F
  quote B
end
bundle s with credit "x", s
publish s to web
`), data);
  assert.equal(strong.ok, true);
  const seg = strong.segments.get('s');
  assert.equal(seg.effectiveLevel, LEVELS.observed);
  assert.equal(seg.escalated, true);
  // bad 仅转述：不扩大，可编译
  assert.equal(bad.ok, true);
});

test('跨站同号材料未登记同一原件，成组引用报错', async () => {
  const data = await scenario();
  const ast = parseProgram(`
source A2 at west status observed
group eastCopies of A A2
  quote A
end
segment s requires A
  quote A
end
bundle s with credit "x", s
publish s to web
`);
  const compiled = compileProgram(ast, data);
  assert.ok(codes(compiled).includes('NOT_SAME_ORIGINAL'));
});

test('登记同一原件后成组引用放行', async () => {
  const data = await scenario();
  const ast = parseProgram(`
source A2 at east status observed
same-as A2 to A
group eastCopies of A A2
  quote A
end
segment s requires A
  quote A
end
bundle s with credit "x", s
publish s to web
`);
  const compiled = compileProgram(ast, data);
  assert.equal(compiled.ok, true);
});

test('别名时间窗落空与未知来源都报错', async () => {
  const data = await scenario();
  const ast = parseProgram(`
source F at south status observed window t1..t3
segment s requires A
  alias f for F window t9
  alias g for GONE
end
bundle s with credit "x", s
publish s to web
`);
  const compiled = compileProgram(ast, data);
  assert.ok(codes(compiled).includes('WINDOW_MISS'));
  assert.ok(codes(compiled).includes('UNKNOWN_SOURCE'));
});

test('bundle 担保同样取最弱段落', async () => {
  const data = await scenario();
  const ast = parseProgram(`
segment hi requires A
  quote A
end
segment lo requires B
  quote B
end
bundle mix with credit "x", hi, lo
publish mix to web
`);
  const compiled = compileProgram(ast, data);
  assert.equal(compiled.bundles.get('mix').level, LEVELS.quoted);
});
