import type { Plugin } from "@opencode-ai/plugin";
import { tool } from "@opencode-ai/plugin";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { openReadOnly } from "./db.ts";
import { extractSession, renderMarkdown } from "./archive.ts";

const DB_PATH = process.env.OPENCODE_DB ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "opencode", "opencode.db");

export const CleanSessionPlugin: Plugin = async ({ client, directory }) => ({
  tool: {
    clean_session: tool({
      description: "Summarize the current session, archive its full history to Markdown, and create a fresh session seeded with the summary.",
      args: {},
      async execute(_args, ctx) {
        const sid = ctx.sessionID;
        const dir = ctx.directory || directory;
        const read = async () => {
          const db = await openReadOnly(DB_PATH); // read-only: never written
          try { return extractSession(db, sid); } finally { db.close(); }
        };

        // 1. Make sure a fresh compaction summary exists.
        let x = await read();
        const before = x.compactionSeq;
        if (x.model) {
          try {
            await client.session.summarize({ path: { id: sid }, query: { directory: dir }, body: x.model, throwOnError: true });
            x = await read();
          } catch (e) {
            if (x.summary === null) throw new Error(`Summarize failed and no earlier summary exists: ${e}`);
          }
        } else if (x.summary === null) {
          throw new Error("No model recorded for this session; cannot summarize.");
        }
        if (x.summary === null) throw new Error("No compaction summary found after summarize.");
        void before;

        // 3. Archive
        const archDir = join(dir, ".opencode", "archives");
        await mkdir(archDir, { recursive: true });
        const ts = new Date().toISOString().replace(/[:.]/g, "-");
        const file = join(archDir, `${sid}_${ts}.md`);
        await writeFile(file, renderMarkdown(sid, x), "utf8");

        // 4. New session + seed message (no AI reply)
        const created = await client.session.create({
          query: { directory: dir }, body: { title: `${x.title || "Session"} (clean)` }, throwOnError: true,
        });
        const newID = (created as any).data.id as string;
        await client.session.prompt({
          path: { id: newID }, query: { directory: dir }, throwOnError: true,
          body: {
            noReply: true,
            parts: [{ type: "text", text:
`This is a clean continuation of a previous session (${sid}).

## Summary of previous work
${x.summary}

## Full history archive
The complete earlier conversation (user/assistant text) is saved at:
${file}

Do not read it up front. Only consult it (grep / read specific sections) when the summary lacks a detail you need.` }],
          },
        });

        // 5. Mark old session (API has no archive endpoint in v1 SDK -> rename)
        try {
          await client.session.update({ path: { id: sid }, query: { directory: dir }, body: { title: `[archived] ${x.title || sid}` } });
        } catch { /* non-fatal */ }

        return `Clean session created: ${newID}\nArchive: ${file}\nSwitch to it with the session list (/sessions) and pick "${x.title || "Session"} (clean)".`;
      },
    }),
  },
});

export default CleanSessionPlugin;
