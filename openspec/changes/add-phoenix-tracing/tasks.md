# Tasks

## 1. 初始化与导出

- [x] 1.1 添加兼容的 Phoenix/OpenInference 和 OpenTelemetry 依赖及锁文件；验证依赖安装与 TypeScript 类型检查。
- [x] 1.2 实现仅在 `PHOENIX_TRACING_ENABLED=true` 时启用的初始化、LangChain instrumentation 和 endpoint 配置；用隔离进程及本地接收器验证禁用、默认地址和自定义地址。
- [x] 1.3 实现导出/初始化失败的可见告警及正常退出时的有界刷新；用不可达和失败接收器验证 agent 继续运行且失败被报告。
- [x] 1.4 更新 `.env.example` 与 README，记录启动方式、开关、endpoint、完整内容和隐私风险；核对示例与实际配置一致。

## 2. 回合与调用链

- [x] 2.1 为非空用户回合创建根 span 和每进程 session ID；验证同进程多回合 trace 不同且 session 相同，不同进程 session 不同。
- [x] 2.2 为 lead、`run_phase`、phase、模型和工具建立正确的异步父子关系，覆盖 Azure OpenAI 与 Ollama；用模拟模型和接收器断言嵌套 span 及可用 token 用量。
- [x] 2.3 捕获完整模型输入输出和裁剪前的工具输出；用长工具结果验证 trace 中保留完整内容，而模型收到的裁剪结果不变。
- [x] 2.4 记录工具拒绝、工具错误及模型错误的状态；通过测试验证错误被追踪且原有返回和传播方式不变。

## 3. 集成验证

- [x] 3.1 使用本地模拟模型和接收器验证完整多回合及 phase 调用链，包括 Phoenix 不可用时的告警和继续执行。
- [x] 3.2 运行 `pnpm test:azureopenai` 与 `pnpm typecheck`，确认预算、确认、phase 隔离和现有功能没有回归。
- [x] 3.3 在可用的本地 Docker Phoenix 中验证一次实际 trace、session 关联和完整内容；若服务不可用，记录未验证项而不报告成功。
