import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProgram, tokenize, unquote } from '../src/parser.mjs';

test('tokenize 支持引号字符串与行内注释', () => {
  assert.deepEqual(tokenize('source A at east # 注释'), ['source', 'A', 'at', 'east']);
  const tokens = tokenize('bundle lead with credit "西站 转述", lead');
  assert.equal(tokens[4], '"西站 转述"');
  assert.equal(unquote(tokens[4]), '西站 转述');
});

test('解析完整程序为带行号的 AST', () => {
  const ast = parseProgram(`
source A at east status observed
segment lead requires A
  quote A note "原话"
  note "正文"
end
bundle lead with credit "注释", lead
publish lead to web, mini
`);
  assert.equal(ast.statements[0].kind, 'source');
  const segment = ast.statements.find((s) => s.kind === 'segment');
  assert.equal(segment.id, 'lead');
  assert.equal(segment.body.length, 2);
  assert.equal(segment.endLine, 6);
  const publish = ast.statements.find((s) => s.kind === 'publish');
  assert.deepEqual(publish.targets, ['web', 'mini']);
});

test('未闭合字符串与缺少 end 都报错', () => {
  assert.throws(() => parseProgram('note "没闭合'), (err) => err.code === 'PARSE_UNCLOSED_STRING');
  assert.throws(() => parseProgram('segment lead requires A\n'), /缺少 end/);
  assert.throws(() => parseProgram('end\n'), /没有匹配的块/);
});

test('来源语句解析时间窗与转述关系', () => {
  const ast = parseProgram('source B at west status quoted from A window t1..t2');
  const src = ast.statements[0];
  assert.equal(src.status, 'quoted');
  assert.equal(src.ref, 'A');
  assert.deepEqual(src.windows, ['t1..t2']);
});

test('顶层语句误入块内被拒', () => {
  assert.throws(() => parseProgram('segment s requires A\n  source X at n status observed\nend'), /不能出现在 segment 块内/);
});
