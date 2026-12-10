# 从空循环构建 Coding Agent Harness

这是 AI Engineer Code Summit 2026 的 Workshop 项目。从一个空的 `while (true)` 循环开始，逐步构建 Coding Agent Harness：加入 tools、guardrails、context、phases，支持不同模型与新的应用领域；最后把同一套 agent loop 作为 API 运行，并看看哪些部分仍需要自己实现。

本仓库由我手工从原始 [harness-workshop](https://github.com/TejasQ/harness-workshop) fork 而来。选择手工 fork，是希望重新梳理每一个 step，让每一步都有明确的主题和意义，能够循序渐进地理解整个 harness 是如何构建出来的，而不只是搬运最终代码。

**模型迁移计划：**计划将默认 GenAI LLM model base 从 Anthropic / Claude 切换到 OpenAI Codex。默认入口 `harness.ts` 目前仍使用 Anthropic SDK、`ANTHROPIC_API_KEY` 和 Claude 模型；`langchain-azure-openai/harness.ts` 是单独的 Azure OpenAI 示例，不代表默认入口已完成迁移。

## 环境准备

如需从上游仓库开始并跟随全部 Workshop branches，可执行以下命令。如果你已经在当前手工 fork 的工作副本中，跳过 `git clone` 和 `cd` 两行即可。

```sh
git clone https://github.com/TejasQ/harness-workshop.git
cd harness-workshop
for n in 0 1 2 3 4 5 6 7 8; do git branch --track $n origin/$n; done   # 为每个 step 建立本地 branch
pnpm install
cp .env.example .env   # 填入 ANTHROPIC_API_KEY，或运行 `ant auth login`
```

需要 Node.js 22 或更高版本以及 [pnpm](https://pnpm.io)。Step 6 需要 [Ollama](https://ollama.com)。Step 7 需要 Daiku script key（可在 daiku.ai 的 Developers 页面获取）。Step 8 使用 Claude Managed Agents，所有 API 账号均可使用。

`langchain-azure-openai/` 是基于 LangChain `AzureChatOpenAI` 的 Azure OpenAI 版本，包含独立的 `harness.ts`、`agent.ts`、`tools.ts`、`coding.ts`、`guardrails.ts` 和 `terminal.ts`。`coding.ts` 提供 `read_file`、`list_files`、`write_file`、`edit_file` 和 `bash`；写文件、编辑文件和运行 shell 命令前需要确认。每个任务最多调用模型 25 次或累计 300,000 tokens；服务未返回 token 用量时会停止。将 `.env.example` 中的 `AZURE_OPENAI_API_*` 配置复制到 `.env` 并填入 Azure 资源信息后，运行 `pnpm start:azureopenai`。默认 deployment name 为 `gpt-5.4-2026-03-05`，也可以通过 `AZURE_OPENAI_API_DEPLOYMENT_NAME` 覆盖。

`AZURE_OPENAI_ENDPOINT` 和 `AZURE_OPENAI_BASE_PATH` 是可选的；如已设置，必须是完整的 HTTP(S) URL，且分别优先于 instance name 和 endpoint。无需时请从 `.env` 中删除或留空。运行 `pnpm test:azureopenai` 可运行 Azure 版本的单元测试；测试使用本地模拟服务，不会调用真实 API。

Azure 版本的 lead agent 可以通过 `run_phase` 将多部分任务交给独立的 phase。每个 phase 只接收自己的任务说明，使用普通 coding tools，不能继续派生 phase，并向 lead 返回简短说明；文件系统仍然共享，写入和 shell 操作仍需确认。每个用户回合的 lead 和所有 phase 共享 25 次模型调用、300,000 tokens 的预算，达到任一上限后不再调用模型；下一回合重新计数。

该版本也可通过 LangChain 的 Ollama 集成运行支持 tool calling 的本地模型。先启动 Ollama 并执行 `ollama pull granite4:tiny-h`，然后运行：

```sh
AZURE_HARNESS_PROVIDER=ollama OLLAMA_MODEL=granite4:tiny-h pnpm start:azureopenai
```

`AZURE_HARNESS_PROVIDER` 默认为 `azure`；`ollama` 模式不需要 Azure 凭据，`OLLAMA_MODEL` 默认为 `granite4:tiny-h`，`OLLAMA_URL` 默认为 `http://localhost:11434`。Ollama 模式沿用同一套工具、确认、phase 和共享预算；服务未返回有效 token 用量时同样停止。`MODEL` 仍只用于默认的 Anthropic 入口。

### Phoenix 追踪

LangChain 版本的 Phoenix 追踪默认关闭。启动本地 Phoenix 后，可通过 `.env` 设置 `PHOENIX_TRACING_ENABLED=true`，再运行 `pnpm start:azureopenai`；Azure 和 Ollama 模式均适用。默认导出到 `http://localhost:6006/v1/traces`，可用 `PHOENIX_COLLECTOR_ENDPOINT` 覆盖。导出失败会显示警告，但不会停止 agent。

**隐私提示：**启用后会记录完整提示词、模型回复、代码、文件内容、工具参数和输出，可能包含敏感信息；请仅连接可信的 Phoenix 服务。完整内容也会增加存储和性能开销。正常退出时会尝试刷新 trace，强制终止或崩溃时可能丢失尚未导出的数据。

## Python Notebooks

先安装 [uv](https://docs.astral.sh/uv/getting-started/installation/)，然后在仓库根目录运行：

```sh
uv sync
uv run python -m ipykernel install --sys-prefix --name diy-harness --display-name "Python (diy-harness)"
uv run jupyter lab notebooks/
```

`uv sync` 会创建项目本地的 `.venv` 隔离环境，并安装锁定版本的 JupyterLab 和 ipykernel。在 JupyterLab 中为 notebook 选择 **Python (diy-harness)** kernel。当前仓库中的 `notebooks/dial-api-test.ipynb` 为空，需要补充内容后才能执行。

## 如何跟随 Workshop

每个 step 对应一个 branch：`0`、`1`、`2`……`8`。每一步只引入一个新概念，通常会体现在一个新增文件中。`CHANGELOG.md` 记录了每一步的变更、对应 prompt 以及可以尝试的练习。

你不需要频繁切换 branch 才能继续学习。可以留在自己的 branch 上逐步实现：

```sh
git switch -c mine main       # 只需执行一次：从空项目开始（或用 `0` 跳过第一步）
```

之后，每个 step 可以按以下流程进行：

1. **阅读下一步说明：** `git show 3:CHANGELOG.md | head -20`
2. **使用 Vibe Coding 实现：** 将该条目中的 prompt 提交给你的 coding agent。
3. **运行项目：** `pnpm start`
4. **与参考实现比较：** `git diff 3 -- '*.ts'` 查看自己的实现与参考实现有何不同。
5. **只看这一步的改动：** `git diff 2 3` 查看完整的 step diff。
6. **提交并继续：** `git commit -am "step 3"`

如果进度落后或实现出现问题，可以取回参考文件继续：

```sh
git restore --source 3 -- .   # 将所有文件还原为 branch 3 的版本，但保留当前 branch
git checkout 3                # 或直接切换到该 branch
```

## Workshop Steps

| Branch | 新增内容 | 新文件 |
| --- | --- | --- |
| `0` | 空循环：一组 messages，每轮调用一次模型 | `harness.ts` |
| `1` | 一个 tool，以及模型请求调用 tool 时的循环逻辑 | `agent.ts`、`tools.ts` |
| `2` | Tool registry：read、list、write、edit、bash | `coding.ts` |
| `3` | Guardrails：step 和 token 上限，以及修改前的确认 | `guardrails.ts` |
| `4` | Context：Anthropic 缓存、结果裁剪、compaction 和成本统计；Azure OpenAI 固定 system prompt、结果裁剪和 token 用量 | `context.ts` |
| `5` | Phases：lead agent 在新的 context 中分阶段委派任务，并返回简短说明 | `phases.ts` |
| `6` | 支持不同模型：通过 Ollama 在本地运行 IBM Granite | `model.ts` |
| `7` | 新应用领域：使用已登录的真实 browser | `browser.ts` |
| `8` | 将 loop 作为服务运行：由 Claude Managed Agents 托管执行，tools 仍在本地运行 | `managed.ts` |

完成后，每个文件各自承载一个概念：

| 文件 | 作用 |
| --- | --- |
| `harness.ts` | Terminal：读取输入并交给 agent |
| `terminal.ts` | Terminal 的交互界面：提示、颜色和 spinner |
| `agent.ts` | Agent loop：调用模型、运行模型请求的 tools，并重复执行 |
| `tools.ts` | Tool 的定义，以及 harness 如何查找和运行 tool |
| `coding.ts`、`browser.ts` | 应用领域：tools 和 system prompt |
| `guardrails.ts` | Step 和 token 上限，以及修改前的确认 |
| `context.ts` | Anthropic 缓存、context 压缩、结果裁剪和成本统计；Azure OpenAI 结果裁剪和 token 用量统计 |
| `phases.ts` | Lead agent 将任务分派给使用独立 context 的 agents |
| `model.ts` | 选择使用哪个模型，以及模型运行的位置 |
| `managed.ts` | 托管版本：Anthropic 负责运行 agent loop，tools 仍在本地执行 |

运行 `git log --oneline 8` 可以查看完整的开发过程。

## License

[MIT](LICENSE)
