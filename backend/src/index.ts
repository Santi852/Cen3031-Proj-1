import "dotenv/config";
import { Pool } from "pg";
import { createApp } from "./app.js";
import { readConnectionConfig } from "./sprint2/connections.js";
import { readConfig } from "./config.js";
import { seedDemoProblems } from "./demoConnector.js";
import { startBackgroundJob } from "./sprint2/backgroundJob.js";
import { createProductivityJob } from "./sprint2/productivityJob.js";
import { createSecretBox } from "./sprint2/secrets.js";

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
const stopProductivity =
  config.leetcodeMode === "live" && connections.connectionEncryptionKey
    ? startBackgroundJob(
        createProductivityJob(
          database,
          createSecretBox(connections.connectionEncryptionKey),
        ),
        "Productivity sync failed.",
      )
    : undefined;

function shutdown() {
  const stopped = stopProductivity?.();
  server.close(() => {
    void Promise.resolve(stopped).then(() => database.end());
  });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
