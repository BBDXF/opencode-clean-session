# opencode-clean-session

A `/clean-session` command for [OpenCode](https://opencode.ai): start a **fresh, lean session seeded with a summary**, while the **full conversation is preserved as a searchable Markdown archive**.

## The problem

- Long sessions bloat the context window, raise cost per turn and degrade answer quality.
- Built-in compaction shrinks context but **loses detail** — once compacted, the original wording is gone from the model's view.

`/clean-session` gives you both: a small new context (summary only) and the complete history on disk, which the agent can `grep`/read on demand.

## Flow

```
/clean-session
   │
   ├─1─ client.session.summarize(old)         → compaction summary S_last
   ├─2─ open opencode.db READ-ONLY            → extract user/assistant text before S_last
   │      (tool calls, reasoning, subagent sessions dropped)
   ├─3─ write <project>/.opencode/archives/<session_id>_<timestamp>.md
   ├─4─ client.session.create  → new session
   │    client.session.prompt(noReply:true)   → S_last + archive path + "consult if needed"
   └─5─ rename old session "[archived] …"     → prints new session ID, switch to it
```

## Install

```bash
git clone https://github.com/BBDXF/opencode-clean-session
cd opencode-clean-session && npm install
mkdir -p ~/.config/opencode/{plugin,command}
ln -s "$PWD/src/index.ts" ~/.config/opencode/plugin/clean-session.ts   # or reference in opencode.json "plugin"
cp command/clean-session.md ~/.config/opencode/command/
```

## Usage

In any session type `/clean-session`. The output shows the new session ID and archive path; switch to the new session via the session list. The old session is renamed with an `[archived]` prefix.

## Safety

- `opencode.db` is opened **read-only** (`bun:sqlite` `readonly`); it is never written.
- All writes to OpenCode state go through the official SDK/API (create session, send message, rename title).
- The only file written is the Markdown archive under `.opencode/archives/`.

## Limitations

- Depends on the OpenCode v2 DB schema (`session_v2`, `session_message`; tested on 2.2.6). The schema is validated at runtime and the tool fails with a clear error if it differs.
- Needs a model recorded on the session to call summarize; falls back to an existing compaction summary if summarize fails.
- Archive contains text only (no tool output / reasoning). The v1 SDK has no archive endpoint, so the old session is renamed instead.
- Override DB path with `OPENCODE_DB`.

## Development

```bash
npx tsc --noEmit
TEST_DB=/tmp/opencode/opencode.db npm test   # run against a COPY of the DB
```

## 中文简介

长会话会让上下文膨胀、成本升高、质量下降;而 compaction 会丢失细节。`/clean-session` 会:总结当前会话 → 只读读取 opencode.db 并把完整对话(仅用户/助手文本)导出为 `.opencode/archives/` 下的 Markdown → 通过 API 新建会话并注入摘要与归档路径 → 给旧会话加 `[archived]` 前缀。数据库全程只读,写入仅通过官方 API。注意:依赖 DB 表结构,升级 OpenCode 后可能失效(会明确报错)。

## License

MIT
