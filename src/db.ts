// Read-only SQLite access. Uses bun:sqlite (inside OpenCode) or node:sqlite (tests/Node).
export interface Row { [k: string]: unknown }
export interface ReadDb {
  all(sql: string, ...params: unknown[]): Row[];
  close(): void;
}

export async function openReadOnly(path: string): Promise<ReadDb> {
  const bunMod = "bun:sqlite";
  const nodeMod = "node:sqlite";
  if ((globalThis as any).Bun) {
    const { Database } = await import(bunMod);
    const db = new Database(path, { readonly: true });
    return {
      all: (sql, ...p) => db.query(sql).all(...p) as Row[],
      close: () => db.close(),
    };
  }
  const { DatabaseSync } = await import(nodeMod);
  const db = new DatabaseSync(path, { readOnly: true });
  return {
    all: (sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as Row[],
    close: () => db.close(),
  };
}
