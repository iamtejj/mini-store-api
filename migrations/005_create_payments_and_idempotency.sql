CREATE TABLE payments (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- RESTRICT: money history must survive; an order with a payment cannot be deleted.
  order_id           BIGINT NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  amount_cents       INTEGER NOT NULL CHECK (amount_cents >= 0),
  provider_reference TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Last safety net: whatever the code does, one order can be paid only once.
CREATE UNIQUE INDEX payments_order_id_key ON payments (order_id);

CREATE TABLE idempotency_keys (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  -- Fingerprint of the request that first used this key (method + path + body).
  request_hash    TEXT NOT NULL,
  -- The saved answer. It is filled in the same transaction that did the work,
  -- so another request can never see this row half-finished.
  response_status INTEGER,
  response_body   JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Keys belong to a user: two users may use the same key text.
  UNIQUE (user_id, idempotency_key)
);