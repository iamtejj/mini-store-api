CREATE TABLE orders (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- RESTRICT: you cannot delete a user who has orders (history must survive).
  user_id     BIGINT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  status      TEXT NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'paid', 'shipped', 'cancelled')),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- "Show my orders, newest first" is the most common query.
CREATE INDEX orders_user_created_idx ON orders (user_id, created_at DESC);

CREATE TABLE order_items (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- CASCADE: items have no meaning without their order.
  order_id         BIGINT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  -- RESTRICT: a product that was ever sold cannot be deleted (deactivate it instead).
  product_id       BIGINT NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
  quantity         INTEGER NOT NULL CHECK (quantity > 0),
  -- Price SNAPSHOT: copied from the product at purchase time. If the product
  -- price changes tomorrow, old orders must not change.
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  -- The same product appears once per order (increase quantity instead).
  UNIQUE (order_id, product_id)
);

-- The UNIQUE above already indexes order_id. This one serves "which orders contain product X".
CREATE INDEX order_items_product_idx ON order_items (product_id);