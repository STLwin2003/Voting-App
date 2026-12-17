import { Router } from "express";
import type { RequestHandler } from "express";
import type { AuthEnvironment } from "../../config/env.js";
import { parseAuthEnvironment } from "../../config/env.js";
import { createAuthenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import type { AuthRepository } from "../auth/auth.types.js";
import { authRepository } from "../auth/auth.repository.js";
import { HttpError } from "../../utils/http-error.js";
import {
  createMajorSchema,
  listMajorsQuerySchema,
  majorIdSchema,
  setMajorStatusSchema,
  updateMajorSchema,
} from "./majors.schemas.js";
import type { MajorManagementRepository } from "./majors.repository.js";
import { majorManagementRepository } from "./majors.repository.js";

export interface MajorsRouterOptions {
  repository?: MajorManagementRepository;
  authRepository?: AuthRepository;
  getConfig?: () => AuthEnvironment;
}

function validationMessage(issues: Array<{ path: PropertyKey[]; message: string }>): string {
  return issues
    .map((issue) => `${issue.path.map(String).join(".") || "body"}: ${issue.message}`)
    .join("; ");
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function adminOnly(repository: AuthRepository, getConfig: () => AuthEnvironment): RequestHandler[] {
  return [
    createAuthenticate(repository, getConfig),
    authorize("ADMIN", "SUPER_ADMIN"),
  ];
}

export function createMajorsRouter(
  options: MajorsRouterOptions = {},
): ReturnType<typeof Router> {
  const router = Router();
  const studentRepository = options.authRepository ?? authRepository;
  const repository = options.repository ?? majorManagementRepository;
  const getConfig = options.getConfig ?? parseAuthEnvironment;

  router.get("/", async (_request, response) => {
    const majors = await studentRepository.listActiveMajors();
    response.status(200).json({ success: true, majors });
  });

  router.get("/manage", ...adminOnly(studentRepository, getConfig), async (request, response) => {
    const parsed = listMajorsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      throw new HttpError(400, validationMessage(parsed.error.issues));
    }
    const result = await repository.list(parsed.data);
    response.status(200).json({
      success: true,
      majors: result.majors,
      pagination: {
        page: parsed.data.page,
        pageSize: parsed.data.page_size,
        total: result.total,
        totalPages: Math.ceil(result.total / parsed.data.page_size),
      },
    });
  });

  router.post("/", ...adminOnly(studentRepository, getConfig), async (request, response) => {
    const parsed = createMajorSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, validationMessage(parsed.error.issues));
    }
    try {
      const major = await repository.create(parsed.data);
      response.status(201).json({ success: true, major });
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new HttpError(409, "A major with this name or code already exists");
      }
      throw error;
    }
  });

  router.patch("/:id", ...adminOnly(studentRepository, getConfig), async (request, response) => {
    const id = majorIdSchema.safeParse(request.params.id);
    if (!id.success) throw new HttpError(400, "Invalid major ID");
    const parsed = updateMajorSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, validationMessage(parsed.error.issues));
    }
    try {
      const major = await repository.update(id.data, parsed.data);
      if (!major) throw new HttpError(404, "Major not found");
      response.status(200).json({ success: true, major });
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new HttpError(409, "A major with this name or code already exists");
      }
      throw error;
    }
  });

  router.patch("/:id/status", ...adminOnly(studentRepository, getConfig), async (request, response) => {
    const id = majorIdSchema.safeParse(request.params.id);
    if (!id.success) throw new HttpError(400, "Invalid major ID");
    const parsed = setMajorStatusSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, validationMessage(parsed.error.issues));
    }
    const major = await repository.setActive(id.data, parsed.data.is_active);
    if (!major) throw new HttpError(404, "Major not found");
    response.status(200).json({ success: true, major });
  });

  return router;
}
