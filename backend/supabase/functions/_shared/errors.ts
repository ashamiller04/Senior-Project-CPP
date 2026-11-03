export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function badAnswer(message: string): never {
  throw new ApiError(422, "INVALID_ANSWER", message);
}

export function configurationError(): never {
  throw new ApiError(500, "INVALID_LEVEL_CONFIGURATION", "This exercise is not configured correctly.");
}
