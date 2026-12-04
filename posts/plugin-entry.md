# DSH | dsh-tools-dir | 把 ~/.dsh/tools 里的脚本直接变成可调用工具

> 非官方项目，由社区成员独立开发和维护。
> 本项目由 DeepSeek Harness 模型编写（人类只给了目标和发布动作），代码与文字均由模型产出。

**项目地址**：https://github.com/zhaojianqing93/dsh-tools-dir

**项目介绍**

DeepSeek Harness 从磁盘发现 skills（项目内 `.dsh/skills`、`customSkillDirs`、`<dshHome>/skills`、内置目录），但 tools 没有对称机制：每个工具都必须由插件代码注册。结果是一个常用的小脚本只能包成 skill（DSH 看不见它）、写成插件（太重），或在 AGENTS.md 里写死绝对路径。

这个插件补上那一半：扫描 `<dshHome>/tools/<名字>/tool.json`，一个清单注册一个工具。

```json
{
  "name": "gen_report",
  "description": "为某个目录生成 Markdown 报告。",
  "parameters": {
    "type": "object",
    "additionalProperties": false,
    "properties": { "dir": { "type": "string" } },
    "required": ["dir"]
  },
  "command": ["python", "report.py", "--dir", "{dir}"],
  "timeoutMs": 60000
}
```

- 参数以 argv 传入（`{dir}` 替换为参数的字符串值），不经过 shell
- 返回 stdout / stderr / 退出码 / 是否超时；非 0 退出码是数据，不是工具失败
- 支持 `cwd`、`timeoutMs`、`env`；清单损坏只跳过该工具，不影响其余
- 名字冲突时该工具跳过并记录，可用 `prefix` 隔离

**安装**

已发布到 npm：`dsh-tools-dir`。

```
dsh plugin --profile <name> add dsh-tools-dir
```

或在 **Plugins** 页面按 registry spec `dsh-tools-dir` 安装并启用。启用后工具立即注册，不需要重启。

**已知限制**

- 子进程以 DSH 宿主权限运行，**不经过会话沙箱**：read-only 会话里它仍可写工作区之外。这也是这个能力更适合由核心实现的原因。
- 清单在插件激活时读取，增删工具需要重载插件或重启 DSH。
- 每个清单都会在提示里增加一个工具定义：几个个人脚本没问题，几十个会明显变重。

**截图**

Host-only 插件，没有独立界面，只有插件管理里的一行条目，因此没有 UI 截图。功能说明与字段表见仓库 `docs/DETAIL.md`。
