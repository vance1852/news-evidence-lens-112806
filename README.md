# 现场来源标注的出处类型与素材再发布

fixtures/program.txt 是交接的源文本。fixtures/scenario.json 保存编制条件、目标和演练记录。所有媒体内容、人物编号及播出端均为本地合成资料。

## 资料约定

source 的 kind 是编辑在输入中登记的证据等级，issued 保留实际出站内容引用，patch 描述发布方能力。

## 读取资料

使用 Node.js 24.22.2 和 JavaScript ESM，依赖为 Node.js 标准库。在根目录执行 `node --test` 核对和读取交换资料。运行 `node bundle.mjs` 查看源字节数和场景字段，或传入另一份同结构目录。manifest.json 保存源文本及场景文件的 SHA-256。

## 带出处类型的稿件语言

在交换资料之上实现了一门行式稿件 DSL（`programs/*.dsl`），由 `src/` 下的纯标准库 ESM 工具链编译并执行拼稿、发布。

### 出处类型（证据级别）

| 级别 | 名称 | 含义 |
| --- | --- | --- |
| `observed` (2) | 现场观察 | 记者原创目击 |
| `quoted` (1) | 据转述 | 经确认的转述，强度随上游原件 |
| `pending` (0) | 待核实 | 待核补充，不能单独支撑更强说法 |

多出处合并只取**最弱级别**为全段担保，并输出限定说法（【现场观察】/【据转述】/【待核实】），禁止以最强来源为全段担保。

### 语句一览

```
source A at east status observed [from B] [window t1..t2 ...]   # 来源身份、站点、时间窗
same-as A2 to A                                                  # 跨站同号材料登记为同一原件
segment lead requires A B [corroborate F]                       # 拼段声明依赖与补证
  alias eastRecord for A [window t]                             # 局部别名（可带时间点）
  quote eastRecord as "东站记录" note "原话……"                  # 引注与必要说明
  note "正文"
end
group eastCopies of A A2                                        # 成组引用（成员须同一原件）
bundle lead with credit "完整可见注释", lead                    # 拼稿
publish lead to web, mini [independent]                         # 发布；independent 为独立稿
revise A to quoted                                              # 原始材料修订
platform mini credit 60 patch on                                # 页面能力变更
```

### 编译期定位的问题

- `CIRCULAR_NO_ROOT`：环形转述在没有原始出处时互证（如 C→D→C），降 `pending` 并阻断相关稿件；
- `DANGLING_REF`：转述链指向未登记来源，原始出处缺失；
- `SCOPE_ESCALATION`：使用范围扩大，例如把“据另一站转述”显示成“本记者现场观察”；任何强于原证据的标注必须有达标 `corroborate` 补证；
- `NOT_SAME_ORIGINAL`：不同记者站的同号材料未登记 `same-as` 就成组共享证据；
- `WINDOW_MISS` / `UNKNOWN_SOURCE`：别名时间点落空窗、引注未登记来源；
- `WEAK_CORROBORATION`：补证不达标，维持原限定说法。

编译错误只阻断归因到的 bundle，同一程序里的合规稿件照常发布；问题稿件发 `blocked` 回执并保留旧版证据范围。

### 发布与回执

- 可见注释宽度按码点计算（`levels.displayWidth`）。注释超宽且平台 `patch:false` 时，不允许裁掉原话/引述关系后当同一发布，回执为 `held`（撤回待确认），证据范围完整保留；
- `patch:true` 的平台可换版：已发过的稿件收到 `correction`，回执经 `replacedReceiptSeq` 链回原版；
- 各端状态独立：mini 端是否换版完全看本端能力与本端回执，不把 web 端已换版的状态当本端；
- `revise` 后重算全部证据级别：已采用内容发更正，未采用内容按新证据重编译，`independent` 稿件单独发出；
- 回执是只追加 JSONL 账本（`out/`，默认不入库），每条都带当时的出处链快照，历史永不改写。

### 命令

```bash
node --test                                   # 27 个测试
node src/cli.mjs compile programs/round1.dsl  # 只编译，输出诊断与稿件级别
node src/cli.mjs run programs/round1.dsl      # 编译并发布，回执写入 out/ledger.jsonl
node src/cli.mjs run programs/round2.dsl      # 第二轮：修订、新来源、平台能力变化
node src/cli.mjs query lead --platform web    # 查某条已发稿各次发布当时的出处
node src/cli.mjs compile programs/negative.dsl# 负面用例：四类编译错误的定位演示
```

### 模块

| 文件 | 职责 |
| --- | --- |
| `src/parser.mjs` | 词法/语法分析，产出带行号 AST |
| `src/levels.mjs` | 证据级别、最弱合并、限定说法、码点宽度 |
| `src/registry.mjs` | 来源登记、同一原件关系、时间窗、转述链级别与环检测 |
| `src/compiler.mjs` | 出处类型检查、补证/范围扩大判定、bundle 担保级别 |
| `src/publisher.mjs` | 宽度决策、各端状态机、更正链、修订重算 |
| `src/ledger.mjs` | 只追加 JSONL 回执账本与历史查询 |
| `src/cli.mjs` | compile / run / query 入口 |
