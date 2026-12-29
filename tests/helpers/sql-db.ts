// PGlite (Postgres real em WASM) com ambiente Supabase SIMULADO (supabase/tests/supabase_mocks.sql).
// Não é integração Supabase real. Somente dados sintéticos.
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { pageinspect } from '@electric-sql/pglite/contrib/pageinspect';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const migrationsDir = join(root, 'supabase', 'migrations');

export const migrationFiles = () => readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
export const readMigration = (f: string) => readFileSync(join(migrationsDir, f), 'utf8');

export async function createDb(filter: (file: string) => boolean = () => true) {
  const db = await PGlite.create({ extensions: { pageinspect } });
  await db.exec('create extension if not exists pageinspect');
  await db.exec(readFileSync(join(root, 'supabase', 'tests', 'supabase_mocks.sql'), 'utf8'));
  for (const f of migrationFiles().filter(filter)) await db.exec(readMigration(f));
  return db;
}

export type Who = string | 'service';

export function asUser(db: PGlite, users: Record<string, string>) {
  const as = <T = Record<string, any>>(who: Who, sql: string, params: unknown[] = []) =>
    db.transaction(async (tx: Transaction) => {
      const role = who === 'service' ? 'service_role' : 'authenticated';
      await tx.query(`set local role ${role}`);
      if (users[who]) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: users[who], role })]);
      return tx.query<T>(sql, params);
    });
  const rows = async <T = Record<string, any>>(who: Who, sql: string, params: unknown[] = []) => (await as<T>(who, sql, params)).rows;
  const errCode = async (who: Who, sql: string, params: unknown[] = []) => {
    try { await as(who, sql, params); } catch (e) { return (e as { code?: string }).code ?? 'ERR'; }
    return null;
  };
  return { as, rows, errCode };
}
