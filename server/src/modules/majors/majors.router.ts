import { Router } from "express";
import type { AuthRepository } from "../auth/auth.types.js";
import { authRepository } from "../auth/auth.repository.js";

export function createMajorsRouter(
  repository: AuthRepository = authRepository,
): ReturnType<typeof Router> {
  const router = Router();
  router.get("/", async (_request, response) => {
    const majors = await repository.listActiveMajors();
    response.status(200).json({ success: true, majors });
  });
  return router;
}
