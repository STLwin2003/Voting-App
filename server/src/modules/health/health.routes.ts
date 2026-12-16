import { Router } from "express";

export const healthRouter = Router();

healthRouter.get("/", (_request, response) => {
  response.status(200).json({
    success: true,
    message: "Voting system API is running",
    timestamp: new Date().toISOString(),
  });
});
