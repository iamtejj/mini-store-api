import { pool } from "../db.js";

// Usage: npm run make-admin -- someone@example.com
// There is no API for becoming an admin on purpose: it is done from the server side.
async function main(): Promise<void> {
  const email = process.argv[2];
  if (!email) throw new Error("Usage: npm run make-admin -- <email>");

  const { rowCount } = await pool.query("UPDATE users SET role = 'admin' WHERE lower(email) = lower($1)", [email]);
  console.log(rowCount === 1 ? `${email} is now an admin` : `no user with email ${email}`);
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(err);
    await pool.end();
    process.exit(1);
  });