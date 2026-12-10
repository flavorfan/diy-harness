# Proposal

## Why

LangChain agent 的一次交互可能跨越多个模型调用、工具和独立 phase，目前缺少可关联的调用链，难以排查行为和性能问题。接入本地 Phoenix 可以观察这些步骤及其输入输出。

## What Changes

- 为 LangChain 入口提供默认关闭、显式启用的 Phoenix trace 导出，默认连接本机 Phoenix。
- 每个用户回合产生独立 trace；同一终端进程中的回合使用同一个 session ID 关联。
- 覆盖 Azure OpenAI 和 Ollama 下的 lead、phase、模型和工具调用，记录完整输入输出、状态、耗时和可用的 token 用量。
- Phoenix 导出失败时明确警告，但不阻断 agent；保留现有预算、工具确认和对话行为。
- 说明完整 trace 可能包含代码、命令及其他敏感信息。

## Capabilities

### New Capabilities

- `agent-tracing`: LangChain agent 的回合、phase、模型与工具调用追踪及 Phoenix 导出。

### Modified Capabilities

无。

## Impact

- 影响 `langchain-azure-openai/` 的启动、agent 循环、phase 和工具路径，以及相关测试和使用文档。
- 需要 Phoenix/OpenInference 和 OpenTelemetry 的 TypeScript 依赖及可选环境变量；连接用户本地启动的 Phoenix 服务。
- 不覆盖默认 Anthropic agent，不负责部署 Phoenix，也不修改 Python 参考项目。
