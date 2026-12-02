# 第一轮演练（可发布版）：在交接的场景数据上拼稿与多端发布。
# A=东站现场观察；B=西站据 A 转述；E=北站独立观察；F=南站新登记的现场来源。

# 来源身份与时间窗（场景数据之外的本地声明）
source F at south status observed window 2026-12-02T08:00..2026-12-02T12:00

segment lead requires A B
  alias eastRecord for A
  alias westRelay for B
  quote eastRecord as "东站记录" note "原话：会场外排长队"
  quote westRelay note "西站确认转述东站"
  note "西站据东站现场记录转述"
end

# 北站独立稿：independent 发布，不并入 lead 的担保
segment brief requires E
  quote E note "北站记者现场目击"
  note "北站观察到会场开启"
end

# 补证演示：B 只是转述，要写现场级说法必须有达标补证 F
segment leadStrong requires B corroborate F
  alias westRelay for B
  quote westRelay
  note "现场级别说法，由南站补证支撑"
end

bundle lead with credit "西站转述，来源为东站记录；原话：会场外排长队", lead
bundle brief with credit "北站记者现场观察", brief
bundle leadStrong with credit "南站现场补证，西站转述已核对", leadStrong

publish lead to web, mini
publish brief to web, mini independent
publish leadStrong to web
