export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly title: string,
    message: string,
    public readonly code = "APP_ERROR",
    public readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(
    fields: Record<string, string[]>,
    message = "Please check the highlighted fields and try again.",
  ) {
    super(400, "Invalid request", message, "VALIDATION_ERROR", fields);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Please sign in to continue.") {
    super(401, "Sign in required", message, "UNAUTHORIZED");
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have access to this resource.") {
    super(403, "Access denied", message, "FORBIDDEN");
  }
}

export class NotFoundError extends AppError {
  constructor(message = "We couldn't find that item.") {
    super(404, "Not found", message, "NOT_FOUND");
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, "Couldn't complete that action", message, "CONFLICT");
  }
}

export class TooLargeError extends AppError {
  constructor(maxBytes: number) {
    super(
      413,
      "File is too large",
      `Choose a PDF smaller than ${Math.floor(maxBytes / 1024 / 1024)} MB.`,
      "FILE_TOO_LARGE",
    );
  }
}

export class ProviderError extends AppError {
  constructor(
    message = "The AI service is temporarily unavailable. Please try again shortly.",
  ) {
    super(
      503,
      "Service temporarily unavailable",
      message,
      "PROVIDER_UNAVAILABLE",
    );
  }
}
