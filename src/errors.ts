// An error that knows which HTTP response it should become.
export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(404, "NOT_FOUND", message);
  }
}

// 401: "I do not know who you are" (no token, bad token, wrong password).
export class UnauthorizedError extends AppError {
  constructor(code: string, message: string) {
    super(401, code, message);
  }
}

// 409: the request is fine, but it clashes with data that already exists.
export class ConflictError extends AppError {
  constructor(code: string, message: string) {
    super(409, code, message);
  }
}

// Thrown by the repository when an email already exists (Postgres error 23505).
// Not an HTTP error: the service decides what it means for the client.
export class DuplicateEmailError extends Error {
  constructor(public email: string) {
    super(`Email '${email}' already exists`);
  }
}

// 403: "I know who you are, and you are not allowed to do this."
export class ForbiddenError extends AppError {
  constructor(message = "You are not allowed to do this") {
    super(403, "FORBIDDEN", message);
  }
}

// Thrown by the repository when a product sku already exists (Postgres error 23505).
export class DuplicateSkuError extends Error {
  constructor(public sku: string) {
    super(`SKU '${sku}' already exists`);
  }
}

// 422: the request is well-formed, but it breaks a business rule.
export class UnprocessableError extends AppError {
  constructor(code: string, message: string, details?: unknown) {
    super(422, code, message, details);
  }
}