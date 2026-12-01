export function up(pgm) {
  pgm.sql(`CREATE TABLE weekly_leaderboard_snapshots (
    week_start date PRIMARY KEY CHECK (extract(isodow FROM week_start)=1),
    locked_at timestamptz NOT NULL,
    standings jsonb NOT NULL
  )`);
}

export function down(pgm) {
  pgm.dropTable("weekly_leaderboard_snapshots");
}
