import type { ErrorRequestHandler } from "express";
import { HttpError } from "../utils/http-error.js";

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  _next,
) => {
  void _next;
  const statusCode =
    error instanceof HttpError
      ? error.statusCode
      : typeof error === "object" &&
          error !== null &&
          "statusCode" in error &&
          typeof error.statusCode === "number"
        ? error.statusCode
        : 500;
  const message =
    error instanceof Error && statusCode < 500
      ? error.message
      : "Internal server error";

  response.status(statusCode).json({ success: false, message });
};
