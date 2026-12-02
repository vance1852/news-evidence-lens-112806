// 稿件语言解析器：行式语句 + 块结构（segment / group 以 end 结束）。
// 解析结果是带行号的 AST，所有语义检查交给 compiler。

// 拆词：双引号字符串作为单个 token（保留引号，由 unquote 还原）。
export function tokenize(line) {
  const tokens = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === ' ' || ch === '\t') { i += 1; continue; }
    if (ch === '#') break; // 行内注释
    if (ch === '"') {
      let j = i + 1;
      let raw = '"';
      while (j < line.length && line[j] !== '"') {
        if (line[j] === '\\' && j + 1 < line.length) {
          raw += line[j] + line[j + 1];
          j += 2;
        } else {
          raw += line[j];
          j += 1;
        }
      }
      if (j >= line.length) {
        const err = new Error('字符串缺少闭合引号');
        err.code = 'PARSE_UNCLOSED_STRING';
        throw err;
      }
      raw += '"';
      tokens.push(raw);
      i = j + 1;
    } else {
      let j = i;
      while (j < line.length && line[j] !== ' ' && line[j] !== '\t' && line[j] !== '#') j += 1;
      let word = line.slice(i, j);
      // 逗号（含全角）仅作列表分隔，不进入 token。
      word = word.replace(/[,，]+$/g, '');
      if (word) tokens.push(word);
      i = j;
    }
  }
  return tokens;
}

export function unquote(token) {
  if (token.startsWith('"') && token.endsWith('"')) {
    return token.slice(1, -1).replace(/\\(.)/g, '$1');
  }
  return token;
}

function fail(line, message) {
  const err = new Error(`第 ${line} 行：${message}`);
  err.code = 'PARSE_ERROR';
  err.line = line;
  throw err;
}

function expect(line, tokens, index, wanted) {
  if (tokens[index] !== wanted) {
    fail(line, `第 ${index + 1} 个词应为 “${wanted}”，实际为 “${tokens[index] ?? '（缺词）'}”`);
  }
}

function readString(line, tokens, index) {
  const token = tokens[index];
  if (token === undefined) fail(line, `第 ${index + 1} 个词缺少字符串`);
  if (!token.startsWith('"')) fail(line, `第 ${index + 1} 个词应为引号字符串`);
  return unquote(token);
}

function parseSource(line, t) {
  expect(line, t, 0, 'source');
  const node = { kind: 'source', line, id: t[1], site: undefined, status: undefined, ref: undefined, windows: [] };
  if (!node.id) fail(line, 'source 缺少来源身份');
  let i = 2;
  while (i < t.length) {
    if (t[i] === 'at') { node.site = t[++i]; i += 1; }
    else if (t[i] === 'status') {
      node.status = t[++i];
      if (!['observed', 'quoted', 'pending'].includes(node.status)) fail(line, `未知出处类型 ${node.status}`);
      i += 1;
    } else if (t[i] === 'from') { node.ref = t[++i]; i += 1; }
    else if (t[i] === 'window') {
      node.windows.push(t[++i]); i += 1;
    } else fail(line, `source 语句无法识别 “${t[i]}”`);
  }
  if (!node.site || !node.status) fail(line, 'source 必须登记站点 at 与出处类型 status');
  return node;
}

function parseSimple(header) {
  const [line, t] = header;
  switch (t[0]) {
    case 'source':
      return parseSource(line, t);
    case 'same-as': {
      // same-as X to Y：X 与 Y 登记为同一原件
      if (t[2] !== 'to') fail(line, 'same-as 语句形式应为 same-as X to Y');
      return { kind: 'sameAs', line, id: t[1], original: t[3] };
    }
    case 'alias': {
      // alias X for Y [window W]
      expect(line, t, 2, 'for');
      const node = { kind: 'alias', line, alias: t[1], ref: t[3], window: undefined };
      if (t[4] !== undefined) {
        if (t[4] !== 'window') fail(line, 'alias 尾部只允许 window W');
        node.window = t[5];
      }
      return node;
    }
    case 'quote': {
      // quote S [as X] [note "..."]
      const node = { kind: 'quote', line, ref: t[1], as: undefined, note: undefined };
      let i = 2;
      while (i < t.length) {
        if (t[i] === 'as') { node.as = t[++i]; i += 1; }
        else if (t[i] === 'note') { node.note = readString(line, t, ++i); i += 1; }
        else fail(line, `quote 语句无法识别 “${t[i]}”`);
      }
      return node;
    }
    case 'note': {
      // note "..."：段落正文（可见文字）
      return { kind: 'note', line, text: readString(line, t, 1) };
    }
    case 'bundle': {
      // bundle lead with credit "...", seg1, seg2
      expect(line, t, 2, 'with');
      if (t[3] !== 'credit') fail(line, 'bundle 需以 with credit 给出可见注释');
      const node = { kind: 'bundle', line, id: t[1], credit: readString(line, t, 4), segments: [] };
      for (const token of t.slice(5)) node.segments.push(token);
      if (node.segments.length === 0) fail(line, 'bundle 至少要拼入一个 segment');
      return node;
    }
    case 'publish': {
      // publish lead to web, mini [independent]
      expect(line, t, 2, 'to');
      const node = { kind: 'publish', line, bundle: t[1], targets: [], independent: false };
      let i = 3;
      while (i < t.length) {
        if (t[i] === 'independent') node.independent = true;
        else node.targets.push(t[i]);
        i += 1;
      }
      if (node.targets.length === 0) fail(line, 'publish 缺少目标端');
      return node;
    }
    case 'revise': {
      // revise A to quoted
      expect(line, t, 2, 'to');
      if (!['observed', 'quoted', 'pending'].includes(t[3])) fail(line, `未知出处类型 ${t[3]}`);
      return { kind: 'revise', line, id: t[1], status: t[3] };
    }
    case 'platform': {
      // platform mini credit 40 patch on|off
      expect(line, t, 2, 'credit');
      const node = { kind: 'platform', line, id: t[1], credit: Number(t[3]), patch: undefined };
      if (!Number.isInteger(node.credit) || node.credit < 0) fail(line, 'credit 需为非负整数');
      if (t[4] !== 'patch') fail(line, 'platform 语句需以 patch on|off 结束');
      if (!['on', 'off'].includes(t[5])) fail(line, 'patch 只能是 on 或 off');
      node.patch = t[5] === 'on';
      return node;
    }
    default:
      fail(line, `无法识别的语句 “${t[0]}”`);
  }
}

function parseSegmentHeader(line, t) {
  expect(line, t, 0, 'segment');
  const node = {
    kind: 'segment', line, id: t[1], requires: [], corroborate: [],
    aliases: [], quotes: [], text: undefined,
  };
  if (!node.id) fail(line, 'segment 缺少编号');
  let i = 2;
  while (i < t.length) {
    if (t[i] === 'requires') {
      i += 1;
      while (i < t.length && t[i] !== 'corroborate') { node.requires.push(t[i]); i += 1; }
    } else if (t[i] === 'corroborate') {
      i += 1;
      while (i < t.length) { node.corroborate.push(t[i]); i += 1; }
    } else fail(line, `segment 头部无法识别 “${t[i]}”`);
  }
  return node;
}

function parseGroupHeader(line, t) {
  expect(line, t, 0, 'group');
  expect(line, t, 2, 'of');
  return { kind: 'group', line, id: t[1], source: t[3], members: t.slice(4) };
}

export function parseProgram(text) {
  const lines = String(text).split(/\r?\n/);
  const ast = { statements: [] };
  const stack = []; // {node, endLine}
  const push = (node) => (stack.length ? stack[stack.length - 1].node.body.push(node) : ast.statements.push(node));

  lines.forEach((raw, idx) => {
    const line = idx + 1;
    const stripped = raw.replace(/#.*$/, '');
    const t = tokenize(stripped);
    if (t.length === 0) return;

    if (t[0] === 'end') {
      if (stack.length === 0) fail(line, 'end 没有匹配的块');
      const frame = stack.pop();
      frame.node.endLine = line;
      return;
    }

    if (t[0] === 'segment') {
      const node = parseSegmentHeader(line, t);
      node.body = [];
      push(node);
      stack.push({ node });
      return;
    }
    if (t[0] === 'group') {
      const node = parseGroupHeader(line, t);
      node.body = [];
      push(node);
      stack.push({ node });
      return;
    }
    const node = parseSimple([line, t]);
    if (stack.length) {
      const host = stack[stack.length - 1].node;
      const allowed = host.kind === 'group' ? new Set(['quote']) : new Set(['alias', 'quote', 'note']);
      if (!allowed.has(node.kind)) {
        fail(line, `${node.kind} 语句不能出现在 ${host.kind} 块内`);
      }
    } else if (!['source', 'sameAs', 'alias', 'quote', 'bundle', 'publish', 'revise', 'platform', 'note'].includes(node.kind)) {
      fail(line, `${node.kind} 语句只能出现在块内`);
    }
    push(node);
  });

  if (stack.length) {
    const frame = stack[stack.length - 1];
    fail(frame.node.line, `块 ${frame.node.id} 缺少 end`);
  }
  return ast;
}
