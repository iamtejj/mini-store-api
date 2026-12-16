import { pool, type Db } from "../db.js";
import { DuplicateSkuError } from "../errors.js";
import type { CreateProductInput, UpdateProductInput } from "../product-schemas.js";

export interface Product {
  id: number;
  sku: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface DbProduct {
  id: string;
  sku: string;
  name: string;
  description: string;
  price_cents: number;
  stock: number;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = "id, sku, name, description, price_cents, stock, is_active, created_at, updated_at";

function toProduct(r: DbProduct): Product {
  return {
    id: Number(r.id),
    sku: r.sku,
    name: r.name,
    description: r.description,
    priceCents: r.price_cents,
    stock: r.stock,
    isActive: r.is_active,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// 23505 = unique_violation (products.sku is UNIQUE since Day 1)
function rethrowDuplicateSku(err: unknown, sku: string): never {
  if ((err as { code?: string }).code === "23505") throw new DuplicateSkuError(sku);
  throw err;
}

export async function insertProduct(input: CreateProductInput, db: Db = pool): Promise<Product> {
  try {
    const { rows } = await db.query<DbProduct>(
      `INSERT INTO products (sku, name, description, price_cents, stock, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${COLUMNS}`,
      [input.sku, input.name, input.description, input.priceCents, input.stock, input.isActive],
    );
    return toProduct(rows[0]!);
  } catch (err) {
    return rethrowDuplicateSku(err, input.sku);
  }
}

export async function findProductById(id: number, db: Db = pool): Promise<Product | null> {
  const { rows } = await db.query<DbProduct>(`SELECT ${COLUMNS} FROM products WHERE id = $1`, [id]);
  return rows[0] ? toProduct(rows[0]) : null;
}

// API field name -> database column. Only these can ever appear in the UPDATE.
const UPDATABLE: Record<keyof UpdateProductInput, string> = {
  sku: "sku",
  name: "name",
  description: "description",
  priceCents: "price_cents",
  stock: "stock",
  isActive: "is_active",
};

// Partial update: builds "SET col = $1, col = $2 ..." from the fields that were sent.
// Column names come from the map above, NEVER from user input; values go in as $n parameters.
export async function updateProduct(id: number, patch: UpdateProductInput, db: Db = pool): Promise<Product | null> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const key of Object.keys(UPDATABLE) as (keyof UpdateProductInput)[]) {
    const value = patch[key];
    if (value === undefined) continue;
    params.push(value);
    sets.push(`${UPDATABLE[key]} = $${params.length}`);
  }
  params.push(id);

  try {
    const { rows } = await db.query<DbProduct>(
      `UPDATE products SET ${sets.join(", ")}, updated_at = now()
       WHERE id = $${params.length}
       RETURNING ${COLUMNS}`,
      params,
    );
    return rows[0] ? toProduct(rows[0]) : null;
  } catch (err) {
    return rethrowDuplicateSku(err, patch.sku ?? "");
  }
}

// "Delete" = hide. A product that was ever sold cannot be removed (Day 1: RESTRICT),
// and old orders must keep showing it. Returns false when the id does not exist.
export async function deactivateProduct(id: number, db: Db = pool): Promise<boolean> {
  const { rowCount } = await db.query(
    "UPDATE products SET is_active = false, updated_at = now() WHERE id = $1",
    [id],
  );
  return rowCount === 1;
}

export interface ProductFilters {
  q?: string | undefined;
  minPriceCents?: number | undefined;
  maxPriceCents?: number | undefined;
  inStock?: boolean | undefined;
  includeInactive: boolean;
  sort: "price" | "name" | "createdAt";
  order: "asc" | "desc";
  limit: number;
  offset: number;
}

// Sort choices from the client are mapped to fixed text. User input is never pasted into SQL.
const SORT_COLUMNS = { price: "price_cents", name: "name", createdAt: "created_at" } as const;

// Characters that mean something inside LIKE must be escaped, or searching for "50%" matches everything.
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function listProducts(
  f: ProductFilters,
  db: Db = pool,
): Promise<{ items: Product[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const addParam = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (!f.includeInactive) where.push("is_active = true");
  if (f.q) where.push(`name ILIKE ${addParam(`%${escapeLike(f.q)}%`)} ESCAPE '\\'`);
  if (f.minPriceCents !== undefined) where.push(`price_cents >= ${addParam(f.minPriceCents)}`);
  if (f.maxPriceCents !== undefined) where.push(`price_cents <= ${addParam(f.maxPriceCents)}`);
  if (f.inStock !== undefined) where.push(f.inStock ? "stock > 0" : "stock = 0");
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const column = SORT_COLUMNS[f.sort];
  const direction = f.order === "asc" ? "ASC" : "DESC";
  const filterParams = [...params];
  const limitParam = addParam(f.limit);
  const offsetParam = addParam(f.offset);

  // id is the tiebreaker, so rows with an equal price or name keep a stable order across pages.
  const [page, count] = await Promise.all([
    db.query<DbProduct>(
      `SELECT ${COLUMNS} FROM products ${whereSql}
       ORDER BY ${column} ${direction}, id ${direction}
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    ),
    db.query<{ total: string }>(`SELECT COUNT(*) AS total FROM products ${whereSql}`, filterParams),
  ]);
  return { items: page.rows.map(toProduct), total: Number(count.rows[0]!.total) };
}