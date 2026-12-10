# Spec Delta

## Purpose

为 LangChain agent 提供可关联的回合和调用链追踪，帮助用户在 Phoenix 中观察执行过程并定位问题。

## ADDED Requirements

### Requirement: 追踪须显式启用
系统 SHALL 默认关闭 Phoenix 追踪，并允许用户通过环境变量显式启用；未启用时 SHALL 不初始化 Phoenix 导出或向 Phoenix 发送数据。

#### Scenario: 未启用追踪
- **WHEN** 用户未开启追踪并运行 LangChain agent
- **THEN** agent 正常运行，且不向 Phoenix 导出 trace

#### Scenario: 显式启用追踪
- **WHEN** 用户开启追踪并运行 LangChain agent
- **THEN** 系统启用 Phoenix trace 导出

### Requirement: 可配置 Phoenix endpoint
启用追踪时，系统 SHALL 使用 `PHOENIX_COLLECTOR_ENDPOINT` 指定的 endpoint；未指定时 SHALL 使用 `http://localhost:6006/v1/traces`。

#### Scenario: 使用本地默认 endpoint
- **WHEN** 用户启用追踪但未指定 endpoint
- **THEN** 系统向 `http://localhost:6006/v1/traces` 导出 trace

#### Scenario: 使用指定 endpoint
- **WHEN** 用户启用追踪并指定有效的 `PHOENIX_COLLECTOR_ENDPOINT`
- **THEN** 系统向该 endpoint 导出 trace

### Requirement: 每回合独立追踪并关联会话
系统 SHALL 为每个非空用户回合创建独立 trace，并以终端进程内稳定的 session ID 关联同一对话的各回合；不同进程 SHALL 使用不同 session ID。

#### Scenario: 同一进程的多个回合
- **WHEN** 用户在同一终端进程中提交两个非空回合
- **THEN** Phoenix 收到两条独立 trace，且两条 trace 的 session ID 相同

#### Scenario: 不同终端进程
- **WHEN** 用户分别在两个终端进程中提交回合
- **THEN** 两个进程产生的 trace 使用不同 session ID

### Requirement: 完整调用链
系统 SHALL 在同一回合 trace 中记录 lead agent、各 phase、模型调用及工具执行，并保留它们的父子关系、耗时、状态以及可获得的模型 token 用量。

#### Scenario: Phase 中执行工具
- **WHEN** lead 通过 `run_phase` 委派 phase，且 phase 调用模型和工具
- **THEN** 该回合的 trace 展示 lead、委派工具、phase、模型和工具之间正确的嵌套关系

#### Scenario: 两种模型提供方
- **WHEN** 用户分别使用 Azure OpenAI 和 Ollama 完成包含工具的回合
- **THEN** 两种提供方的 trace 均包含模型和工具调用及其关联关系

#### Scenario: 工具失败或被拒绝
- **WHEN** 工具执行失败或用户拒绝工具操作
- **THEN** 对应 trace 记录失败状态和错误，agent 仍按原有方式处理该结果

### Requirement: 记录完整调用内容
启用追踪时，系统 SHALL 记录每次回合、phase、模型和工具的完整可用输入输出，包括上下文裁剪前的工具输出；系统 SHALL 不因追踪改变模型实际接收的内容。

#### Scenario: 文件工具返回长内容
- **WHEN** 工具返回超过 agent 上下文裁剪阈值的文件内容
- **THEN** trace 包含完整工具输出，模型仍收到原有裁剪规则产生的结果

#### Scenario: 模型输入输出
- **WHEN** 模型收到消息并返回回复
- **THEN** trace 记录模型实际收到的完整消息和返回的完整回复

### Requirement: 导出失败不阻断 agent
Phoenix 不可用或 trace 导出失败时，系统 SHALL 向用户明确警告，并允许 agent 继续按原有逻辑运行。

#### Scenario: Phoenix 未启动
- **WHEN** 追踪已启用但 Phoenix endpoint 无法连接
- **THEN** 用户看到导出失败警告，agent 仍能完成其正常工作

#### Scenario: 正常退出时刷新
- **WHEN** 追踪已启用且进程正常退出
- **THEN** 系统尝试刷新尚未导出的 trace；刷新失败时警告而不掩盖 agent 的结果

### Requirement: 追踪不得改变现有保护行为
启用或禁用追踪 SHALL 不改变共享预算、工具确认、phase 上下文隔离、错误传播或模型可见的消息。

#### Scenario: 用户拒绝写入
- **WHEN** 启用追踪且用户拒绝写入或 shell 工具
- **THEN** 工具操作不会执行，并向模型返回与未启用追踪时一致的拒绝结果

#### Scenario: Phase 消耗共享预算
- **WHEN** 启用追踪的 lead 和 phase 达到共享模型调用或 token 上限
- **THEN** agent 仍按原有预算规则停止模型调用

### Requirement: 明示完整内容的隐私风险
使用文档 SHALL 说明如何启用追踪、配置 endpoint，并警告 trace 可能包含完整提示词、代码、文件内容、工具参数和输出。

#### Scenario: 用户准备启用追踪
- **WHEN** 用户查阅 LangChain agent 的 Phoenix 使用说明
- **THEN** 用户能够找到启用和连接配置，以及完整内容可能包含敏感信息的警告
