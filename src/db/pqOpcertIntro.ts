import { sql } from "../sql";

/** PQ opcert-reuse introduction keys (`poolHash|hotVkey|counter|kesPeriod`) verified on chain. */
export async function ensurePqOpcertIntroTable(): Promise<void> {
    await sql`CREATE TABLE IF NOT EXISTS pq_opcert_intro (key TEXT PRIMARY KEY)`;
}

export async function selectPqOpcertIntros(): Promise<string[]> {
    await ensurePqOpcertIntroTable();
    const rows = (await sql`SELECT key FROM pq_opcert_intro`.values()) as unknown[][];
    return rows.map((r) => String(r[0]));
}

export async function insertPqOpcertIntro(key: string): Promise<void> {
    await ensurePqOpcertIntroTable();
    await sql`INSERT OR IGNORE INTO pq_opcert_intro (key) VALUES (${key})`;
}
