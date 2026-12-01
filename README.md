# opencode-clean-session

A `/clean-session` command for [OpenCode](https://opencode.ai) 2.x.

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
opencode plugin add github:BBDXF/opencode-clean-session
opencode service restart
opencode plugin list    # clean-session  <commit>  github:BBDXF/opencode-clean-session
```

This adds `"github:BBDXF/opencode-clean-session"` to the `plugin` list in `~/.config/opencode/opencode.json`. Update with `opencode plugin update`, uninstall with `opencode plugin remove`.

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

## 中文简介

**核心问题:** 超长对话(成千上万次工具调用)会让 OpenCode 会话界面渲染缓慢、卡顿、响应迟钝。`/clean-session` 让新会话只含 **1 条种子消息**,界面立刻变轻;旧的沉重历史转为只含文本(丢弃工具调用)的轻量 Markdown 归档。此外长上下文也会增加成本、降低质量,compaction 又会丢细节。流程:总结当前会话 → 只读读取 opencode.db 并把完整对话(仅用户/助手文本)导出为 `.opencode/archives/` 下的 Markdown → 通过 API 新建会话并注入摘要与归档路径 → 旧会话会同时加 `[archived]` 标题前缀并通过 `PATCH /api/session/{id}` 归档(两步结果分别汇报)。数据库全程只读,写入仅通过官方 API。注意:依赖 DB 表结构,升级 OpenCode 后可能失效(会明确报错)。

**安装:** `opencode plugin add github:BBDXF/opencode-clean-session && opencode service restart`(直接从 git 仓库安装,已在 2.4.2 实测)。

## License

MIT
