# opencode-clean-session

A `/clean-session` command for [OpenCode](https://opencode.ai) 2.x.

[English](#the-headline-problem-huge-sessions-make-the-ui-crawl) | [中文说明](#中文说明)

## The headline problem: huge sessions make the UI crawl

An extremely long conversation, with thousands to tens of thousands of tool calls, makes the OpenCode session UI **render slowly, freeze, and respond sluggishly** — every message and tool call has to be loaded and drawn.

`/clean-session` fixes this: the **new session starts with just ONE seeded message** (the summary + archive pointer), so the UI is instantly light again. The old, heavy history moves into a **lightweight, text-only Markdown archive** (tool calls and reasoning dropped) that the agent can `grep`/read on demand.

Secondary benefits: long contexts also raise cost per turn and degrade answer quality, and built-in compaction loses detail. You get a small clean context *and* the full conversation preserved on disk.

## Flow

```
/clean-session
   │
   ├─1─ ctx.session.compact(old) + wait       → compaction summary S_last
   ├─2─ open opencode.db READ-ONLY            → extract user/assistant text before S_last
   │      (tool calls, reasoning, subagent sessions dropped)
   ├─3─ write <project>/.opencode/archives/<session_id>_<timestamp>.md
   ├─4─ ctx.session.create  → new session
   │    ctx.session.prompt(resume:false)      → S_last + archive path + "consult if needed" (queued, no AI reply)
   └─5─ rename old session "[archived] …" + PATCH /api/session/{id} {archived:true}
   │                                          → reports each outcome + new session ID
```

## Install (OpenCode 2.x, tested on 2.4.2)

### Option A: install directly from the git repo (recommended)

```bash
opencode plugin add github:BBDXF/opencode-clean-session#master
opencode service restart
opencode plugin list    # clean-session  <commit>  github:BBDXF/opencode-clean-session
```

This adds `"github:BBDXF/opencode-clean-session#master"` to the `plugin` list in `~/.config/opencode/opencode.json`. Keep the `#master` suffix so `opencode plugin update` follows new commits (without it the install stays pinned). Update with `opencode plugin update`, uninstall with `opencode plugin remove`.

### Option B: local clone (for development)

OpenCode 2 loads local plugins from `~/.config/opencode/plugins/` (or `.opencode/plugins/` per project). `@opencode/plugin` is provided by the host, so no extra install is needed at runtime. Don't combine with Option A (the command would register twice).

```bash
git clone https://github.com/BBDXF/opencode-clean-session
cd opencode-clean-session && npm install      # only needed for typechecking/tests
mkdir -p ~/.config/opencode/plugins
ln -s "$PWD" ~/.config/opencode/plugins/clean-session
opencode service restart
opencode plugin list    # should show clean-session
```

The plugin registers both the `/clean-session` command and a `clean_session` tool. (OpenCode 1.x plugins do not run on 2.x; this package targets 2.x only.)

## Usage

In any session type `/clean-session`. The output shows the new session ID and archive path; switch to the new session via the session list. The old session is renamed with an `[archived]` prefix and archived.

## Safety

- `opencode.db` is opened **read-only** (`bun:sqlite` `readonly`); it is never written.
- All writes to OpenCode state go through the official SDK/API (create session, send message, rename title).
- The only file written is the Markdown archive under `.opencode/archives/`.

## Limitations

- Depends on the OpenCode v2 DB schema (`session_v2`, `session_message`; tested on 2.2.6 and 2.4.2; assistant text is read from `session_part` when present). The schema is validated at runtime and the tool fails with a clear error if it differs.
- Compaction runs asynchronously (waits up to 3 min); falls back to an existing compaction summary if compaction fails.
- The seed message is queued in the new session's inbox and delivered with your first prompt there.
- Archive contains text only (no tool output / reasoning). The old session is ALWAYS both renamed with an `[archived]` prefix and archived via `PATCH /api/session/{id}` `{"archived":true}`; each outcome is reported separately. The in-process plugin client silently drops `archived` (2.4.x) and the HTTP server needs credentials, so the plugin calls the route through the authenticated `opencode` CLI (`opencode api session.update`); `opencode` must be on PATH. Writes to an archived session unarchive it, so the plugin re-asserts the flag for ~24 s in the background.
- Override DB path with `OPENCODE_DB`.

## Development

```bash
npx tsc --noEmit
TEST_DB=/tmp/opencode/opencode.db npm test   # run against a COPY of the DB
```

## 中文说明

### 解决什么问题

当一个 OpenCode 会话变得非常长，尤其是累积了**成千上万次工具调用**之后：

- 会话界面**渲染缓慢、卡顿甚至卡死**，每条消息和工具调用都要加载、绘制；
- 输入和切换**响应迟钝**；
- 上下文过长，每轮**成本更高、回答质量下降**；
- 内置的压缩（compaction）会**丢失细节**。

`/clean-session` 一条命令解决：

- **新会话只有 1 条初始消息**（摘要 + 归档路径），界面立刻恢复流畅；
- **旧历史转为轻量的纯文本 Markdown 归档**（去掉工具调用和思考过程），需要时 AI 可以直接搜索、查阅；
- **旧会话自动归档**，不再挤占会话列表。

### 工作流程

1. 压缩当前会话，生成最新摘要；
2. **只读**打开 `opencode.db`，提取摘要之前的用户 / 助手纯文本；
3. 写入 `<项目目录>/.opencode/archives/<session_id>_<时间戳>.md`；
4. 通过 API 新建会话，写入摘要、归档路径和查阅说明；
5. 旧会话标题加上 `[archived]` 前缀，并通过 `PATCH /api/session/{id}` 归档（两步结果分别汇报）。

### 安装

```bash
opencode plugin add github:BBDXF/opencode-clean-session#master
opencode service restart
opencode plugin list    # 应能看到 clean-session
```

> 写成 `#master` 才能通过 `opencode plugin update` 跟随更新；不带它会固定在首次安装的版本。

### 使用

在任意会话中输入 `/clean-session`，完成后在会话列表中切换到新会话 `<原标题> (clean)` 继续工作。

### 安全性

- 数据库全程**只读**，从不直接写入；
- 所有状态变更都通过 OpenCode 官方 API；
- 唯一写入的文件是 `.opencode/archives/` 下的 Markdown 归档。

### 注意事项

- 依赖 OpenCode v2 数据库表结构（已在 2.2.6、2.4.2 测试），升级后若结构变化会明确报错；
- 归档旧会话需要 `opencode` 命令在 PATH 中；
- 新会话的初始消息会在你第一次发言时一并送出；
- 归档只保留文字，不含工具输出。

## License

MIT
