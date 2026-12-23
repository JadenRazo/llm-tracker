import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { inspect } from "node:util";
import { Pool } from "pg";
import { sql } from "drizzle-orm";
import { addressOf, databaseConfig, readLogin } from "../src/lib/db/login";
import { withMigrationDb } from "../src/lib/db/migration-login";

const URL_WITHOUT = "postgres://tracker_app@db.invalid:6432/claude_tracker";
const secret = (password: string, username = "tracker_app") => JSON.stringify({ username, password });

test("without a secret id nothing changes and nothing is fetched", () => {
  const url = "postgres://a:b@localhost:5433/c";
  assert.deepEqual(databaseConfig({ DATABASE_URL: url }, () => assert.fail("read")), { connectionString: url });
  assert.throws(() => databaseConfig({ DATABASE_SECRET_ID: "x" }), /DATABASE_URL environment variable is not set/);
});

test("connections share one read, and the password is not in the configuration", async () => {
  let reads = 0;
  const config = databaseConfig({ DATABASE_URL: URL_WITHOUT, DATABASE_SECRET_ID: "x" }, async () => (reads++, secret("hunter-2")));
  assert.deepEqual([config.host, config.port, config.database, config.user], ["db.invalid", 6432, "claude_tracker", "tracker_app"]);
  const password = config.password as () => Promise<string>;
  assert.deepEqual(await Promise.all([password(), password(), password()]), ["hunter-2", "hunter-2", "hunter-2"]);
  assert.equal(reads, 1);
  assert.doesNotMatch(inspect(config, { depth: 5 }), /hunter-2/);
});

test("a password left in the address is not used", () => {
  assert.doesNotMatch(inspect(addressOf("postgres://u:left-behind@h:1/d")), /left-behind/);
});

test("a failed read is tried again, and an error never quotes the secret", async () => {
  const answers = [() => Promise.reject(new Error("throttled")), async () => secret("second")];
  const config = databaseConfig({ DATABASE_URL: URL_WITHOUT, DATABASE_SECRET_ID: "x" }, () => answers.shift()!());
  const password = config.password as () => Promise<string>;
  await assert.rejects(password(), /throttled/);
  assert.equal(await password(), "second");
  for (const text of ["not json hunter-2", '{"password":"hunter-2"}', "null", undefined]) {
    await assert.rejects(readLogin("the-id", async () => text), (error: Error) => /the-id does not hold/.test(error.message) && !/hunter-2/.test(inspect(error)));
  }
});

// A server that asks for a password in plain text and answers as PostgreSQL or PgBouncer would.
async function fakeServer(right: string, code: string) {
  const message = (type: string, body: Buffer) => {
    const head = Buffer.alloc(5);
    head.write(type);
    head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  };
  const server = createServer((socket) => {
    let started = false;
    socket.on("error", () => {});
    socket.on("data", (data) => {
      if (!started) {
        started = true;
        socket.write(message("R", Buffer.from([0, 0, 0, 3])));
      } else if (data.toString("latin1", 0, 1) === "p") {
        if (data.toString("utf8", 5, data.length - 1) === right) {
          socket.write(Buffer.concat([message("R", Buffer.alloc(4)), message("Z", Buffer.from("I"))]));
        } else {
          socket.end(message("E", Buffer.from(`SFATAL\0C${code}\0Mrefused\0\0`)));
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const open = () => new Promise<number>((resolve, reject) => server.getConnections((error, count) => (error ? reject(error) : resolve(count))));
  return { port: (server.address() as AddressInfo).port, open, close: () => server.close() };
}

for (const [who, code] of [["PostgreSQL", "28P01"], ["PgBouncer", "08P01"]]) {
  test(`a refusal by ${who} makes the next connection read the secret again`, async () => {
    const server = await fakeServer("new", code);
    const passwords = ["old", "new"];
    const pool = new Pool({
      ...databaseConfig({ DATABASE_URL: `postgres://u@127.0.0.1:${server.port}/d`, DATABASE_SECRET_ID: "x" }, async () => secret(passwords.shift() ?? assert.fail("read too often"))),
      max: 2,
    });
    await assert.rejects(pool.connect(), { code });
    const first = await pool.connect();
    const second = await pool.connect();   // and then it is kept
    first.release(true);
    second.release(true);
    server.close();
  });
}

test("a failed read of the secret leaves no connection open", async () => {
  const server = await fakeServer("right", "28P01");
  const pool = new Pool({
    ...databaseConfig({ DATABASE_URL: `postgres://u@127.0.0.1:${server.port}/d`, DATABASE_SECRET_ID: "x" }, () => Promise.reject(new Error("no access"))),
    max: 2,
  });
  for (let i = 0; i < 3; i++) await assert.rejects(pool.connect(), /no access/);
  await setTimeout(100);
  assert.equal(await server.open(), 0);
  server.close();
});

// Against a real server: CI's own throwaway PostgreSQL, or one named by hand. Never production.
const testUrl = process.env.FRONTIER_TEST_DATABASE_URL;
const local = testUrl && ["127.0.0.1", "localhost"].includes(new URL(testUrl).hostname);

test("a migration signs in as its own login", { skip: !local }, async () => {
  const { user } = addressOf(testUrl!);
  const password = decodeURIComponent(new URL(testUrl!).password);
  const env = { DATABASE_URL: testUrl!.replace(/\/\/[^@]*@/, "//somebody_else@"), DATABASE_MIGRATE_SECRET_ID: "y" };
  const result = await withMigrationDb((db) => db.execute(sql`select current_user as name`), env, async (id) => (assert.equal(id, "y"), secret(password, user)));
  assert.equal(result.rows[0].name, user);
});
