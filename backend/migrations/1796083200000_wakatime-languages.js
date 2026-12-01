export function up(pgm) {
  pgm.sql(
    "ALTER TABLE daily_totals ADD COLUMN ide_languages jsonb NOT NULL DEFAULT '[]'::jsonb",
  );
}

export function down(pgm) {
  pgm.dropColumn("daily_totals", "ide_languages");
}
