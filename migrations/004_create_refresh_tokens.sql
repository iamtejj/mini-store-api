CREATE TABLE refresh_tokens (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- CASCADE: deleting a user deletes their sessions too.
  user_id    BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- We store only a SHA-256 hash of the token, never the token itself,
  -- so a leaked database cannot be used to log in.
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  -- NULL = still usable. Set when the token is used once (rotation) or on logout.
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- "revoke all tokens of this user" (reuse detection) filters by user_id.
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);