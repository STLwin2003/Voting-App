import type { RequestHandler } from "express";

export const notFoundHandler: RequestHandler = (request, _response, next) => {
  next(
    Object.assign(
      new Error(`Route ${request.method} ${request.originalUrl} not found`),
      { statusCode: 404 },
    ),
  );
};
