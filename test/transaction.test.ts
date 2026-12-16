import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pool, withTransaction, type Db } from "../src/db.js";
import { closeConnections, resetData } from "./helpers.js";

beforeEach(resetData);
after(closeConnections);

const insertUser = (db: Db, email: string) =>
  db.query("INSERT INTO users (email, password_hash, name) VALUES ($1, 'h', 'T')", [email]);

const countUsers = async () => Number((await pool.query("SELECT count(*) AS n FROM users")).rows[0].n);

describe("withTransaction", () => {
  it("commits everything when the function finishes", async () => {
    await withTransaction(async (tx) => {
      await insertUser(tx, "a@example.com");
      await insertUser(tx, "b@example.com");
    });
    assert.equal(await countUsers(), 2);
  });

  it("rolls EVERYTHING back when the function throws, and rethrows the error", async () => {
    await assert.rejects(
      withTransaction(async (tx) => {
        await insertUser(tx, "a@example.com"); // this insert succeeded...
        throw new Error("boom"); // ...but then something went wrong
      }),
      { message: "boom" },
    );
    assert.equal(await countUsers(), 0); // ...so it was undone
  });

  it("nobody outside the transaction sees uncommitted rows", async () => {
    let seenInside = 0;
    let seenOutside = -1;
    await withTransaction(async (tx) => {
      await insertUser(tx, "a@example.com");
      seenInside = Number((await tx.query("SELECT count(*) AS n FROM users")).rows[0].n);
      seenOutside = await countUsers(); // a different connection
    });
    assert.equal(seenInside, 1);
    assert.equal(seenOutside, 0);
  });

  it("gives the connection back even after a failure (the pool does not leak)", async () => {
    for (let i = 0; i < 25; i++) {
      await assert.rejects(withTransaction(async () => { throw new Error("x"); }));
    }
    assert.equal(await countUsers(), 0); // would hang here if connections leaked (pool max is 10)
  });
});