import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from './client';

async function migrate(): Promise<void> {
  const migrations = [
    { id: '0001_legacy_compatibility', path: join(__dirname, 'migrations', '0001_legacy_compatibility.sql') },
    { id: '0002_target_schema', path: join(__dirname, 'schema.sql') },
    { id: '0003_preserve_legacy_data', path: join(__dirname, 'migrations', '0003_preserve_legacy_data.sql') },
    { id: '0004_family_invitations', path: join(__dirname, 'migrations', '0004_family_invitations.sql') },
    { id: '0005_installment_metadata', path: join(__dirname, 'migrations', '0005_installment_metadata.sql') },
    { id: '0006_transaction_recurrences', path: join(__dirname, 'migrations', '0006_transaction_recurrences.sql') },
  ];

  try {
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('patrimonium-schema-migration'))`;
      await tx`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          id VARCHAR(255) PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      for (const migration of migrations) {
        const [applied] = await tx`SELECT id FROM schema_migrations WHERE id = ${migration.id}`;
        if (applied) continue;

        await tx.unsafe(readFileSync(migration.path, 'utf8'));
        await tx`INSERT INTO schema_migrations (id) VALUES (${migration.id})`;
      }
    });
    console.log('Patrimonium database migrations completed.');
  } catch (error) {
    console.error('Patrimonium database migration failed.', error);
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

void migrate();
