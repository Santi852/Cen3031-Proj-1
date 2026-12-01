export function up(pgm) {
  pgm.sql(`ALTER TABLE service_connections
    ADD COLUMN next_sync_at timestamptz NOT NULL DEFAULT '-infinity',
    ADD COLUMN sync_failures integer NOT NULL DEFAULT 0`);
  pgm.sql(`CREATE INDEX service_connections_due
    ON service_connections(next_sync_at, user_id, provider)
    WHERE status='connected' AND token_ciphertext IS NOT NULL`);
}

export function down(pgm) {
  pgm.sql("DROP INDEX service_connections_due");
  pgm.dropColumn("service_connections", ["next_sync_at", "sync_failures"]);
}
