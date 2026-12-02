# 第二轮演练：原始材料修订后的更正/保留/独立稿，以及新来源与页面能力变化。
# 与第一轮共用同一账本，query 可追溯每条已发稿当时的出处。

# 新来源登记（下一次用新来源继续处理）
source F at south status observed window 2026-12-02T08:00..2026-12-02T12:00
source G at east status observed window 2026-12-02T13:00..2026-12-02T18:00
# 跨站同号材料现在正式登记为同一原件，成组引用才允许共享证据
source A2 at east status observed
same-as A2 to A

group eastCopies of A A2
  quote A
end

# 页面能力变化：mini 端扩容并具备换版能力
platform mini credit 60 patch on

# 原始材料修订：A 的原创目击被撤，降为经确认的转述
revise A to quoted

# 修订后重写 lead：已采用内容发更正；证据仍可追溯到修订前的回执
segment lead requires A B
  alias eastRecord for A
  quote eastRecord note "修订后：东站记录仅为转述"
  note "西站转述东站转述材料，级别已下调"
end

# second 仍引用环形互证的 C/D：保留旧版、不发新稿（编译器继续阻断）
segment second requires C D
  quote C
  note "待核实补充"
end

# brief 未受修订影响：保留旧版即可，不重复发稿
segment brief requires E
  quote E
  note "北站观察到会场开启"
end

# 独立稿：用新来源 G 单独发布，不并入既有稿件
segment followup requires G
  quote G note "东站下午新观察"
  note "东站午后补充观察到会场清场"
end

bundle lead with credit "西站转述，东站材料已下调为转述；原话保留", lead
bundle second with credit "西站转述，原始出处暂未核实", second
bundle brief with credit "北站记者现场观察", brief
bundle followup with credit "东站午后现场观察（独立稿）", followup

publish lead to web, mini
publish second to web, mini
publish followup to web, mini independent
