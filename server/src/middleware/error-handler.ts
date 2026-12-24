import type { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { HttpError } from "../utils/http-error.js";

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  request,
  response,
  _next,
) => {
  void _next;
  let statusCode = 500;
  let message = "Internal server error";

  if (error instanceof HttpError) {
    statusCode = error.statusCode;
    message = error.message;
  } else if (error instanceof SyntaxError && "body" in error) {
    statusCode = 400;
    message = "Malformed JSON request body";
  } else if (error instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = `Invalid ${error.path}`;
  } else if (error instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    const firstIssue = Object.values(error.errors)[0];
    message = firstIssue?.message ?? "Validation failed";
  } else if (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
  ) {
    statusCode = error.statusCode;
    if (error instanceof Error && statusCode < 500) {
      message = error.message;
    }
  }

  if (statusCode >= 500 && env.nodeEnv !== "test") {
    console.error(`[${request.requestId ?? "no-req-id"}] Unhandled error:`, error);
  }

  response.status(statusCode).json({
    success: false,
    message,
    ...(request.requestId ? { requestId: request.requestId } : {}),
  });
};
