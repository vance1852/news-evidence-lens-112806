// 证据级别（出处类型）与级别合并规则。
// observed 原创目击 > quoted 经确认的转述 > pending 待核补充。

export const LEVELS = Object.freeze({
  pending: 0,
  quoted: 1,
  observed: 2,
});

export const LEVEL_NAMES = Object.freeze(['pending', 'quoted', 'observed']);

// 面向发布文字的级别称谓。
export const LEVEL_LABELS = Object.freeze({
  observed: '现场观察',
  quoted: '据转述',
  pending: '待核实',
});

export function levelName(rank) {
  const name = LEVEL_NAMES[rank];
  if (!name) throw new Error(`未知证据级别 ${rank}`);
  return name;
}

// 多出处合并：只能取最弱级别为全段担保，不能取最强者。
export function joinLevels(ranks) {
  const list = ranks.filter((rank) => Number.isInteger(rank));
  if (list.length === 0) return LEVELS.pending;
  return Math.min(...list);
}

// 限定说法：不同证据级别并存时必须显式限定。
export function qualifier(rank) {
  return LEVEL_LABELS[levelName(rank)];
}

// 按码点计算可见注释宽度（小屏与网页全文的宽度差异由目标端给出）。
export function displayWidth(text) {
  return [...String(text)].length;
}
