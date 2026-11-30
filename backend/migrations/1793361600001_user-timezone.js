export function up(pgm) {
  pgm.addColumn("users", { time_zone: { type: "text" } });
}

export function down(pgm) {
  pgm.dropColumn("users", "time_zone");
}
