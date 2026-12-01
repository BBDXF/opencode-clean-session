import { Plugin } from "@opencode/plugin";
import { mkdir, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { openReadOnly } from "./db.ts";
import { extractSession, renderMarkdown, type Extracted } from "./archive.ts";

const DB_PATH =
  process.env.OPENCODE_DB ??
  join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "opencode", "opencode.db");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function read(sid: string): Promise<Extracted> {
  const db = await openReadOnly(DB_PATH); // read-only: never written
  try { return extractSession(db, sid); } finally { db.close(); }
}

export default Plugin.define({
  id: "clean-session",
  async setup(ctx) {
    const cleanSession = async (sid: string): Promise<string> => {
      const sessionID = sid as any;
      const info: any = await ctx.session.get({ sessionID });
      const dir: string = info.directory ?? ctx.location.directory;

      // 1. Fresh compaction summary (async in v2: wait for a new compaction message to appear).
      let x = await read(sid);
      const before = x.compactionSeq ?? -1;
      try {
        await ctx.session.compact({ sessionID, delivery: "queue" } as any);
        const deadline = Date.now() + 180_000;
        while (Date.now() < deadline) {
          await sleep(1500);
          x = await read(sid);
          if ((x.compactionSeq ?? -1) > before && x.summary !== null) break;
        }
      } catch (e) {
        if (x.summary === null) throw new Error(`Compaction failed and no earlier summary exists: ${e}`);
      }
      if (x.summary === null) throw new Error("No compaction summary available (session too short to compact?).");

      // 3. Archive
      const archDir = join(dir, ".opencode", "archives");
      await mkdir(archDir, { recursive: true });
      const ts = new Date().toISOString().replace(/[:.]/g, "-");
      const file = join(archDir, `${sid}_${ts}.md`);
      await writeFile(file, renderMarkdown(sid, x), "utf8");

      // 4. New session in the same directory + one seed message, no model reply (resume:false)
      const title = `${x.title || "Session"} (clean)`;
      const created: any = await ctx.session.create({ title, location: { directory: dir } } as any);
      const newID = created.id as string;
      await ctx.session.prompt({
        sessionID: newID as any,
        resume: false,
        text:
`This is a clean continuation of a previous session (${sid}).

## Summary of previous work
${x.summary}

## Full history archive
The complete earlier conversation (user/assistant text only) is saved at:
${file}

Do not read it up front. Only consult it (grep / read specific sections) when the summary lacks a detail you need.`,
      });

      // 5. Mark the old session: ALWAYS both rename ("[archived]" prefix) and archive via API.
      //    Prompt/command/synthetic writes on an archived session UNARCHIVE it (per API docs), and this
      //    session is still busy running us, so after the immediate attempt a background task re-asserts
      //    the archived flag until it sticks.
      let renameStatus = "ok";
      try { await ctx.session.update({ sessionID, title: `[archived] ${x.title || sid}` }); }
      catch (e) { renameStatus = `FAILED (${e instanceof Error ? e.message : e})`; }
      let archiveStatus = await archiveOnce(sessionID);
      void keepArchived(sessionID);
      return [
        `Clean session created: ${newID}`,
        `Archive file: ${file}`,
        `Old session rename "[archived] …": ${renameStatus}`,
        `Old session archive (PATCH archived:true): ${archiveStatus}`,
        `Switch to the new session from the session list: "${title}".`,
      ].join("\n");
    };

    // The in-process plugin client silently drops `archived` (verified 2.4.x), and the HTTP server needs
    // credentials a plugin does not have, so call the server's PATCH /api/session/{id} through the
    // authenticated `opencode api` CLI (same route: {"archived": true}).
    const cli = (args: string[]) =>
      new Promise<string>((resolve, reject) =>
        execFile("opencode", args, { timeout: 30_000 }, (err, out, errOut) => (err ? reject(new Error(errOut || String(err))) : resolve(out))));
    const isArchived = async (sid: string) => {
      const out = await cli(["api", "GET", `/api/session/${sid}`]);
      return Boolean(JSON.parse(out)?.data?.time?.archived);
    };
    const archiveOnce = async (sessionID: any): Promise<string> => {
      try {
        await cli(["api", "session.update", "-d", JSON.stringify({ archived: true }), "--param", `sessionID=${sessionID}`]);
        return (await isArchived(sessionID)) ? "ok" : "requested but not yet reflected (will be retried in background)";
      } catch (e) {
        return `FAILED (${e instanceof Error ? e.message.slice(0, 200) : e})`;
      }
    };

    // Later writes (e.g. our own confirmation message) unarchive the session, so re-assert for a while.
    const keepArchived = async (sessionID: any) => {
      for (let i = 0; i < 6; i++) {
        await sleep(4000);
        try { if (!(await isArchived(sessionID))) await archiveOnce(sessionID); } catch { /* retry */ }
      }
    };

    await ctx.command.transform((editor) => {
      editor.add({
        name: "clean-session",
        description: "Archive this session to Markdown and start a fresh one seeded with a summary",
        execute: async ({ sessionID }) => {
          let msg: string;
          try { msg = await cleanSession(String(sessionID)); }
          catch (e) { msg = `clean-session failed: ${e instanceof Error ? e.message : e}`; }
          try { await ctx.session.synthetic({ sessionID, text: msg, resume: false } as any); } catch { /* feedback is best-effort */ }
        },
      });
    });

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "clean_session",
        description: "Summarize the current session, archive its history to Markdown and create a fresh session seeded with the summary.",
        input: { type: "object", properties: {}, additionalProperties: false },
        execute: async (_input: unknown, context: any) => ({ content: await cleanSession(String(context.sessionID)) }),
      } as any);
    });
  },
});
