const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");
const { Client } = require("pg");

async function main() {
  const url = new URL(fs.readFileSync("/run/secrets/database_url_migrator", "utf8").trim());
  url.username = "goldis";
  url.password = fs.readFileSync("/run/secrets/database_password", "utf8").trim();
  url.pathname = "/postgres";
  const name = `goldis_migration_smoke_dedup_${randomBytes(8).toString("hex")}`;
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query(`CREATE DATABASE "${name}"`);
    const status = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [require.resolve("./migration-smoke.cjs"), "reports", name], {
        env: { ...process.env, DATABASE_URL: url.toString(), WORKER_LIVE_PORTALS: "0" }, stdio: "inherit",
      });
      child.on("error", reject);
      child.on("exit", resolve);
    });
    if (status !== 0) throw new Error("COMPANY_DEDUP_CHECK_FAILED");
  } finally {
    await client.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await client.end();
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
