# ccr

一个极简版的 Claude Code Router：把 `Claude Code` 的 Anthropic 请求转发到不同的 Anthropic-compatible 上游，并通过 `Claude Code` 内置的 `/model` 在两个模型间切换。

## 安装依赖

```bash
bun install
```

## 配置

1) 复制示例配置并填入你的 token：

```bash
cp ccr.config.example.json ccr.config.json
```

也可以用环境变量指定配置文件路径：

```bash
export CCR_CONFIG_PATH=/path/to/ccr.config.json
```

2) 启动本地路由：

```bash
# 前台运行（查看日志）
ccr

# 或后台运行（守护进程）
ccr start

# 停止后台进程
ccr stop

# 查看状态
ccr status

# 传统方式（仍然有效）
bun run start
```

## Claude Code 环境变量（Fish 示例）

把 `ANTHROPIC_BASE_URL` 指向本地路由（保持不变），然后用 `/model` 选择 `deepseek-chat` 或 `MiniMax-M2`：

```fish
set -gx ANTHROPIC_BASE_URL "http://127.0.0.1:8345/anthropic"
set -gx ANTHROPIC_AUTH_TOKEN "ccr-local"  # 任意字符串即可，ccr 会用上游 token 替换
set -gx API_TIMEOUT_MS 600000
set -gx ANTHROPIC_MODEL "deepseek-chat"
set -gx ANTHROPIC_SMALL_FAST_MODEL "deepseek-chat"
set -gx CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC 1
```

然后在 Claude Code 里：
- `/model` → 选择 `deepseek-chat` 或 `minimax-m2`
  - 也支持直接输入别名：`/model MiniMax-M2`（大小写不敏感）
