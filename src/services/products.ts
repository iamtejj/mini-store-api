import { ConflictError, DuplicateSkuError, NotFoundError } from "../errors.js";
import type { CreateProductInput, ListProductsQuery, UpdateProductInput } from "../product-schemas.js";
import {
  deactivateProduct,
  findProductById,
  insertProduct,
  listProducts,
  updateProduct,
  type Product,
} from "../repositories/products.js";
import type { AuthUser } from "../tokens.js";

const isAdmin = (user: AuthUser | undefined): boolean => user?.role === "admin";

export async function listCatalog(query: ListProductsQuery, user: AuthUser | undefined) {
  const { items, total } = await listProducts({
    q: query.q,
    minPriceCents: query.minPrice,
    maxPriceCents: query.maxPrice,
    inStock: query.inStock,
    // Only an admin can ask to see hidden products; for everyone else the flag is ignored.
    includeInactive: query.includeInactive === true && isAdmin(user),
    sort: query.sort,
    order: query.order,
    limit: query.limit,
    offset: query.offset,
  });
  return { data: items, meta: { total, limit: query.limit, offset: query.offset } };
}

// A hidden product looks like a missing one to everyone except admins.
export async function getProduct(id: number, user: AuthUser | undefined): Promise<Product> {
  const product = await findProductById(id);
  if (!product || (!product.isActive && !isAdmin(user))) throw new NotFoundError("Product not found");
  return product;
}

export async function createProduct(input: CreateProductInput): Promise<Product> {
  try {
    return await insertProduct(input);
  } catch (err) {
    if (err instanceof DuplicateSkuError) throw new ConflictError("SKU_TAKEN", "This sku is already in use");
    throw err;
  }
}

export async function changeProduct(id: number, patch: UpdateProductInput): Promise<Product> {
  try {
    const product = await updateProduct(id, patch);
    if (!product) throw new NotFoundError("Product not found");
    return product;
  } catch (err) {
    if (err instanceof DuplicateSkuError) throw new ConflictError("SKU_TAKEN", "This sku is already in use");
    throw err;
  }
}

export async function removeProduct(id: number): Promise<void> {
  if (!(await deactivateProduct(id))) throw new NotFoundError("Product not found");
}