# Design

## Context

参见 proposal。LangChain 入口长期持有消息历史，逐回合调用手写的 `runAgent`；lead 通过工具调用递归启动独立上下文的 phase。模型通过 `AzureChatOpenAI` 或 `ChatOllama` 调用，工具在执行前经过 schema 和确认检查，返回前经过裁剪。两种模型使用同一 agent 循环。

## Goals / Non-Goals

**Goals:**

- 在不改变消息、预算、确认和错误传播的前提下关联回合及嵌套执行。
- 确保可观察到异步导出失败，且失败不影响 agent 的正常工作。
- 既验证 Phoenix 接收的数据，也验证追踪关闭及故障时的原有行为。

**Non-Goals:**

- 部署或管理 Phoenix 服务；追踪默认 Anthropic 入口；新增跨进程持久会话。
- 默认隐藏或裁剪 trace 内容；启用追踪代表用户选择记录完整内容。

## Decisions

### 独立的可选初始化

在 LangChain 入口初始化追踪，`PHOENIX_TRACING_ENABLED=true` 显式开启；默认关闭。使用 `PHOENIX_COLLECTOR_ENDPOINT`，默认 `http://localhost:6006/v1/traces`，并以项目名区分 Phoenix 中的数据。仅在启用时注册 provider 和导出器，避免影响原入口及既有测试。替代方案是默认开启，但会让没有 Phoenix 的用户产生网络流量，且意外收集完整内容。

参考 Python 实验的集中初始化，但不照搬 `auto_instrument=True`：TypeScript 使用 Phoenix OpenTelemetry 注册及 OpenInference LangChain instrumentation，按其文档对 callback manager 进行手动 instrumentation。须在首个模型或工具调用前完成初始化，并在实现时核实 ESM 模块加载顺序、版本兼容和实际覆盖，而非假定自动埋点覆盖全部路径。

### 回合根 span 与嵌套上下文

启动时生成一次随机 session ID；每次非空输入创建新的回合根 span，并把 session ID 附到根 span。通过异步上下文将模型、工具和 `run_phase` 的递归调用关联到该根；为手写 agent/phase 补充 span。避免为已被自动埋点覆盖的调用重复创建等价 span，但必须确保拒绝执行、工具错误和子 phase 都能表示正确的父子关系。

```text
session
  +-- turn trace
  |     +-- lead
  |           +-- model
  |           +-- run_phase tool
  |                 +-- phase
  |                       +-- model / tool
  +-- next turn trace
```

使用每进程 session 而不是让整段对话共用一条 trace：每回合可以独立结束和导出，同时仍可按 session 查看多轮历史。

### 保留原始输出及错误

捕获工具返回值时在现有 `fit` 裁剪之前记录完整内容，而模型继续接收原有裁剪结果；模型 span 记录实际请求消息和完整响应。确认拒绝及工具异常标记失败并保留错误，不改变现有返回或传播路径。避免将配置凭据主动附加到 span；完整业务输入输出仍可能包含敏感数据，需明确告知用户。

### 失败告警和进程结束

导出器或 processor 的失败回调必须接入明确的用户可见警告，不能依赖仅在调试级别出现的诊断日志。导出及初始化故障不得改变 agent 返回值、工具执行或预算逻辑；避免一次故障产生无限量重复警告。正常退出时尝试有界刷新和关闭，失败应告警，不能覆盖原有结果或导致无限等待。强制终止或进程崩溃不保证数据送达。

替代方案是同步等待每个 span 导出或在 Phoenix 不可用时终止任务，但这会阻断用户的编码工作。

## Risks / Trade-offs

- [完整 trace 可能包含私有代码、命令及敏感内容] → 默认关闭、文档明确提示，仅向用户配置的 endpoint 导出。
- [自动埋点未覆盖 Ollama、手写委派或确认失败] → 使用本地模拟模型和接收器检查实际 span 树与错误，并对缺口补充手动 span。
- [原始工具结果可能很大] → 不改变输出完整性要求，在文档中提示存储与性能成本；不把 trace 内容再送入模型。
- [异步 exporter 错误或退出时数据丢失] → 显式监听导出结果、告警并测试有界刷新；说明异常终止不保证送达。
- [全局 instrumentation 污染测试或其他入口] → 严格按开关初始化，通过隔离进程验证禁用与启用路径。

## Migration Plan

安装新增依赖并更新环境变量说明；用户启动现有本地 Phoenix 后显式启用。回退时关闭追踪即可恢复原有行为；实现及依赖可独立撤回，不迁移会话数据。
