/** An error whose message is safe to show to the end user. */
export class UserError extends Error {
  constructor(message: string, public code = "invalid") {
    super(message);
  }
}
export class ForbiddenError extends UserError {
  constructor(message = "You don't have permission to do that.") {
    super(message, "forbidden");
  }
}
export class NotFoundError extends UserError {
  constructor(what = "Record") {
    super(`${what} not found.`, "not_found");
  }
}
