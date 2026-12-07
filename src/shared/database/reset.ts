import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '../config/env';
import { sql } from './client';

const databaseUrl = new URL(env.DATABASE_URL);
const databaseName = databaseUrl.pathname.replace(/^\/+/, '');
const localHosts = new Set(['localhost', '127.0.0.1', '::1']);

const migrations = [
  { id: '0001_legacy_compatibility', path: join(__dirname, 'migrations', '0001_legacy_compatibility.sql') },
  { id: '0002_target_schema', path: join(__dirname, 'schema.sql') },
  { id: '0003_preserve_legacy_data', path: join(__dirname, 'migrations', '0003_preserve_legacy_data.sql') },
  { id: '0004_family_invitations', path: join(__dirname, 'migrations', '0004_family_invitations.sql') },
  { id: '0005_installment_metadata', path: join(__dirname, 'migrations', '0005_installment_metadata.sql') },
  { id: '0006_transaction_recurrences', path: join(__dirname, 'migrations', '0006_transaction_recurrences.sql') },
];

async function resetDatabase(): Promise<void> {
  if (
    !localHosts.has(databaseUrl.hostname) ||
    databaseName !== 'patrimonium_db' ||
    process.env.PATRIMONIUM_RESET_CONFIRM !== databaseName
  ) {
    throw new Error(
      'Reset blocked: only localhost/patrimonium_db is allowed, and PATRIMONIUM_RESET_CONFIRM must match the database name.',
    );
  }

  await sql.begin(async (tx) => {
    await tx`DROP SCHEMA IF EXISTS public CASCADE`;
    await tx`CREATE SCHEMA public`;
    await tx`CREATE EXTENSION IF NOT EXISTS pgcrypto`;
    await tx`
      CREATE TABLE schema_migrations (
        id VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    for (const migration of migrations) {
      await tx.unsafe(readFileSync(migration.path, 'utf8'));
      await tx`INSERT INTO schema_migrations (id) VALUES (${migration.id})`;
    }
  });
}

resetDatabase()
  .then(() => {
    console.log(`Database ${databaseName} reset and migrated.`);
  })
  .catch((error: unknown) => {
    console.error(
      'Database reset failed.',
      error instanceof Error ? error.message : 'Unknown error',
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await sql.end();
  });
