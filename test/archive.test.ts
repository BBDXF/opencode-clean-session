import { test } from "node:test";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import { openReadOnly } from "../src/db.ts";
import { extractSession, renderMarkdown } from "../src/archive.ts";

const DB = process.env.TEST_DB ?? "/tmp/opencode/opencode.db";

test("extract + render against DB copy", { skip: !existsSync(DB) && `no DB at ${DB}` }, async () => {
  const db = await openReadOnly(DB);
  try {
    const row = db.all(
      "SELECT session_id FROM session_message WHERE type='compaction' GROUP BY session_id ORDER BY count(*) DESC LIMIT 1")[0];
    assert.ok(row, "need a session with a compaction");
    const x = extractSession(db, String(row.session_id));
    assert.ok(x.summary && x.summary.length > 20);
    assert.ok(x.turns.length > 0);
    assert.ok(x.turns.every((t) => t.text.length > 0 && (t.role === "user" || t.role === "assistant")));
    const md = renderMarkdown(String(row.session_id), x);
    assert.match(md, /## Summary/);
    assert.match(md, /### User/);
    assert.ok(!md.includes('"type":"tool"'));
    assert.throws(() => extractSession(db, "ses_nope"), /not found/);
  } finally { db.close(); }
});
