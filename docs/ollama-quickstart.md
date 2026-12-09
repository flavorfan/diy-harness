# Ollama 快速上手（macOS）

## 安装

使用 Homebrew 安装：

```sh
brew install ollama
```

也可以从 [Ollama 官网](https://ollama.com/download) 下载 macOS 安装包。安装完成后，确认命令可用：

```sh
ollama --version
```

## 启动和关闭服务

需要手动控制服务时，在一个终端窗口运行：

```sh
ollama serve
```

保持该窗口运行；服务默认监听本机的 `http://localhost:11434`。要关闭服务，在这个终端按 `Ctrl+C`。

如果服务已经由 Ollama 应用或其他方式启动，不需要再运行 `ollama serve`。

## 下载并调用模型

在另一个终端窗口运行模型，例如 Granite 4：

```sh
ollama run granite4
```

首次运行会自动下载模型。进入交互对话后，输入问题即可；输入 `/bye` 或按 `Ctrl+D` 退出对话。

也可以先下载模型，再启动：

```sh
ollama pull granite4
ollama run granite4
```

查看本机已下载的模型：

```sh
ollama list
```

停止已加载的模型：

```sh
ollama stop granite4
```

退出模型对话不会关闭 Ollama 服务；要关闭服务，请回到运行 `ollama serve` 的终端按 `Ctrl+C`。

## 可选：使用 Homebrew 管理后台服务

如需让 Ollama 在后台运行并于登录时自动启动：

```sh
brew services start ollama
```

停止后台服务：

```sh
brew services stop ollama
```

使用 `brew services` 管理时，不要同时手动运行 `ollama serve`。

## 官方文档

- [Ollama 下载与安装](https://ollama.com/download)
- [Ollama CLI 文档](https://github.com/ollama/ollama/blob/main/docs/cli.mdx)
