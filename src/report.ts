import { pool } from "./db.js";
import { getOrderDetail, listOrderSummaries } from "./repositories/orders.js";
import { customersWithoutOrders, repeatCustomers, topProducts } from "./repositories/reports.js";

async function main(): Promise<void> {
  console.log("\n-- order 1 in detail (items + total)");
  console.log(JSON.stringify(await getOrderDetail(1), null, 2));

  console.log("\n-- Alice's orders (summary)");
  console.table(await listOrderSummaries(1));

  console.log("\n-- top products by revenue (cancelled orders excluded)");
  console.table(await topProducts(10));

  console.log("\n-- customers who never ordered");
  console.table(await customersWithoutOrders());

  console.log("\n-- customers with 2+ orders");
  console.table(await repeatCustomers(2));
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(err);
    await pool.end();
    process.exit(1);
  });