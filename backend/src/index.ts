import "dotenv/config";
import { Pool } from "pg";
import { createApp } from "./app.js";
import { readConnectionConfig } from "./sprint2/connections.js";
import { readConfig } from "./config.js";
import { seedDemoProblems } from "./demoConnector.js";

const config = readConfig();
const connections = readConnectionConfig();
const database = new Pool({
  connectionString: config.databaseUrl,
  connectionTimeoutMillis: 5000,
  query_timeout: 10000,
  max: 10,
});
database.on("error", () => console.error("Database connection failed."));
if (config.leetcodeMode === "demo") {
  await seedDemoProblems(database);
}
const app = createApp({
  database,
  ...connections,
  jwtSecret: config.jwtSecret,
  frontendOrigin: config.frontendOrigin,
  leetcodeMode: config.leetcodeMode,
});
const server = app.listen(config.port, () =>
  console.log(`API on http://localhost:${config.port}`),
);

function shutdown() {
  server.close(() => {
    void database.end();
  });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
