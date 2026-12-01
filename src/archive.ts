import type { ReadDb } from "./db.ts";

export const REQUIRED_SCHEMA: Record<string, string[]> = {
  session_v2: ["id", "directory", "title", "model"],
  session_message: ["id", "session_id", "type", "seq", "time_created", "data"],
};

export class SchemaError extends Error {}

/** Fail clearly if the OpenCode DB layout differs from what we inspected (v2 schema, OpenCode 2.2.x). */
export function validateSchema(db: ReadDb): void {
  for (const [table, cols] of Object.entries(REQUIRED_SCHEMA)) {
    const have = db.all(`PRAGMA table_info(${table})`).map((r) => String(r.name));
    if (have.length === 0) throw new SchemaError(`opencode.db: table '${table}' not found. Unsupported OpenCode DB schema.`);
    const missing = cols.filter((c) => !have.includes(c));
    if (missing.length) throw new SchemaError(`opencode.db: table '${table}' lacks columns [${missing.join(", ")}]. Unsupported OpenCode DB schema.`);
  }
}

export interface Turn { role: "user" | "assistant"; time: number; text: string }
export interface Extracted {
  title: string;
  directory: string;
  model?: { providerID: string; modelID: string };
  summary: string | null;   // S_last
  compactionSeq: number | null;
  turns: Turn[];
}

function parse(s: unknown): any {
  try { return JSON.parse(String(s)); } catch { return null; }
}

export function extractSession(db: ReadDb, sessionID: string): Extracted {
  validateSchema(db);
  const s = db.all("SELECT id, directory, title, model FROM session_v2 WHERE id = ?", sessionID)[0];
  if (!s) throw new Error(`Session ${sessionID} not found in opencode.db`);
  const m = parse(s.model);
  const comp = db.all(
    "SELECT seq, data FROM session_message WHERE session_id = ? AND type = 'compaction' ORDER BY seq DESC LIMIT 1", sessionID)[0];
  const compData = comp ? parse(comp.data) : null;
  const compSeq = comp ? Number(comp.seq) : null;
  const summary: string | null = compData && typeof compData.summary === "string" && compData.summary.trim() ? compData.summary : null;
  // OpenCode >= 2.4 stores assistant parts in session_part; older rows inline them in data.content.
  const hasParts = db.all("PRAGMA table_info(session_part)").length > 0;
  const partText = new Map<string, string[]>();
  if (hasParts) {
    for (const p of db.all("SELECT message_id, data FROM session_part WHERE session_id = ? AND type = 'text' ORDER BY message_id, ordinal", sessionID)) {
      const t = parse(p.data)?.text;
      if (typeof t === "string") (partText.get(String(p.message_id)) ?? partText.set(String(p.message_id), []).get(String(p.message_id))!).push(t);
    }
  }

  const rows = db.all(
    `SELECT id, type, time_created, data FROM session_message
     WHERE session_id = ? AND type IN ('user','assistant') ${compSeq !== null ? "AND seq < ?" : ""}
     ORDER BY seq ASC`,
    ...(compSeq !== null ? [sessionID, compSeq] : [sessionID]));

  const turns: Turn[] = [];
  for (const r of rows) {
    const d = parse(r.data);
    if (!d) continue;
    let text = "";
    if (r.type === "user") text = typeof d.text === "string" ? d.text : "";
    else if (partText.has(String(r.id))) text = partText.get(String(r.id))!.join("\n\n");
    else if (Array.isArray(d.content)) {
      // keep only plain text parts; drop tool / reasoning / anything else
      text = d.content.filter((p: any) => p?.type === "text" && typeof p.text === "string").map((p: any) => p.text).join("\n\n");
    }
    text = text.trim();
    if (text) turns.push({ role: r.type as "user" | "assistant", time: Number(r.time_created), text });
  }
  return {
    title: String(s.title ?? ""), directory: String(s.directory),
    model: m?.id && m?.providerID ? { providerID: m.providerID, modelID: m.id } : undefined,
    summary, compactionSeq: compSeq, turns,
  };
}

export function renderMarkdown(sessionID: string, x: Extracted, now = new Date()): string {
  const out: string[] = [
    `# Archived session: ${x.title || sessionID}`, "",
    `- Session ID: \`${sessionID}\``,
    `- Directory: \`${x.directory}\``,
    `- Archived at: ${now.toISOString()}`,
    `- Turns: ${x.turns.length} (user/assistant text only; tool calls & reasoning omitted)`, "",
    "## Summary (latest compaction)", "", x.summary ?? "_No summary available._", "",
    "## Conversation", "",
  ];
  for (const t of x.turns) {
    out.push(`### ${t.role === "user" ? "User" : "Assistant"} — ${new Date(t.time).toISOString()}`, "", t.text, "");
  }
  return out.join("\n");
}
