# 负面用例集：编译必须逐条定位并阻断发布。

# 1) 无原始出处的环形转述（C/D 互证）
segment second requires C D
  quote C note "西站待核补充"
  quote D
  note "待核实补充"
end

# 2) 跨站同号材料未登记同一原件，成组引用不得共享证据
source A2 at west status observed
group eastCopies of A A2
  quote A
end

# 3) 别名时间窗落空、引注未知来源
source F at south status observed window 2026-12-02T08:00..2026-12-02T10:00
segment bad requires A
  alias f for F window 2026-12-02T20:00
  alias g for GONE
  quote g
end

# 4) 使用范围扩大：只有转述 B 却要靠不达标补证声称现场观察
segment weak requires B corroborate B
  quote B
end

bundle second with credit "西站转述，原始出处暂未核实", second
bundle bad with credit "问题稿", bad
bundle weak with credit "弱补证", weak

publish second to web, mini
publish bad to web
publish weak to web
