import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { app } from "./app.js";
import { errorHandler } from "./middleware/error-handler.js";

describe("GET /api/v1/health", () => {
  it("returns HTTP 200", async () => {
    const response = await request(app).get("/api/v1/health");
    expect(response.status).toBe(200);
  });

  it("returns the expected response structure", async () => {
    const response = await request(app).get("/api/v1/health");
    expect(response.body).toEqual({
      success: true,
      message: "Voting system API is running",
      timestamp: expect.any(String),
    });
    expect(Number.isNaN(Date.parse(response.body.timestamp))).toBe(false);
  });
});

describe("error responses", () => {
  it("returns HTTP 404 for unknown API routes", async () => {
    const response = await request(app).get("/api/v1/unknown");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      message: "Route GET /api/v1/unknown not found",
    });
  });

  it("uses the centralized error response shape", async () => {
    const testApp = express();
    testApp.get("/failure", (_request, _response, next) =>
      next(new Error("unexpected failure")),
    );
    testApp.use(errorHandler);

    const response = await request(testApp).get("/failure");
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      message: "Internal server error",
    });
  });
});
