import { extname } from "node:path";
import { Router } from "express";
import type { RequestHandler } from "express";
import multer, { MulterError } from "multer";
import type { AuthEnvironment } from "../../config/env.js";
import { parseAuthEnvironment } from "../../config/env.js";
import { createAuthenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import type { AuthRepository } from "../auth/auth.types.js";
import { authRepository } from "../auth/auth.repository.js";
import { HttpError } from "../../utils/http-error.js";
import {
  ContestantCsvValidationError,
} from "./contestants.csv.js";
import type { ContestantRepository } from "./contestants.repository.js";
import { contestantRepository } from "./contestants.repository.js";
import { ContestantImportService } from "./contestants.service.js";
import { previewBatchStore } from "./preview-batch.store.js";
import { confirmImportSchema, contestantListQuerySchema } from "./contestants.schemas.js";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const acceptedMimeTypes = new Set([
  "text/csv",
  "application/csv",
  "application/vnd.ms-excel",
  "text/plain",
]);

export interface ContestantsRouterOptions {
  repository?: ContestantRepository;
  service?: ContestantImportService;
  authRepository?: AuthRepository;
  getConfig?: () => AuthEnvironment;
}

function validationMessage(issues: Array<{ path: PropertyKey[]; message: string }>): string {
  return issues
    .map((issue) => `${issue.path.map(String).join(".") || "body"}: ${issue.message}`)
    .join("; ");
}

function adminOnly(repository: AuthRepository, getConfig: () => AuthEnvironment): RequestHandler[] {
  return [
    createAuthenticate(repository, getConfig),
    authorize("ADMIN", "SUPER_ADMIN"),
  ];
}

const multipartUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0 },
}).single("file");

const uploadCsv: RequestHandler = (request, response, next) => {
  multipartUpload(request, response, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof MulterError && error.code === "LIMIT_FILE_SIZE") {
      next(new HttpError(413, "CSV file must be 2 MB or smaller"));
      return;
    }
    if (error instanceof MulterError) {
      next(new HttpError(400, "CSV upload must contain one file in the file field"));
      return;
    }
    next(new HttpError(400, "Could not read CSV upload"));
  });
};

export function createContestantsRouter(
  options: ContestantsRouterOptions = {},
): ReturnType<typeof Router> {
  const router = Router();
  const repository = options.repository ?? contestantRepository;
  const authRepo = options.authRepository ?? authRepository;
  const getConfig = options.getConfig ?? parseAuthEnvironment;
  const service = options.service ?? new ContestantImportService(repository, previewBatchStore);
  const admin = adminOnly(authRepo, getConfig);

  router.post("/import/preview", ...admin, uploadCsv, async (request, response) => {
    const file = request.file;
    if (!file) throw new HttpError(400, "Choose a CSV file to preview");
    if (extname(file.originalname).toLowerCase() !== ".csv") {
      throw new HttpError(415, "Only .csv files are accepted");
    }
    if (!acceptedMimeTypes.has(file.mimetype.toLowerCase())) {
      throw new HttpError(415, "Upload must have a CSV-compatible content type");
    }
    const userId = request.authUser?.id;
    if (!userId) throw new HttpError(401, "Authentication required");

    try {
      const preview = await service.preview(file.buffer, userId);
      response.status(200).json({ success: true, preview });
    } catch (error: unknown) {
      if (error instanceof ContestantCsvValidationError) {
        throw new HttpError(400, error.message);
      }
      throw error;
    }
  });

  router.post("/import/confirm", ...admin, async (request, response) => {
    const parsed = confirmImportSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, validationMessage(parsed.error.issues));
    }
    const userId = request.authUser?.id;
    if (!userId) throw new HttpError(401, "Authentication required");
    const result = await service.confirm(parsed.data.batchId, userId);
    response.status(200).json({ success: true, ...result });
  });

  router.get("/", ...admin, async (request, response) => {
    const parsed = contestantListQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      throw new HttpError(400, validationMessage(parsed.error.issues));
    }
    const result = await repository.list(parsed.data);
    response.status(200).json({
      success: true,
      contestants: result.contestants,
      pagination: {
        page: parsed.data.page,
        pageSize: parsed.data.page_size,
        total: result.total,
        totalPages: Math.ceil(result.total / parsed.data.page_size),
      },
    });
  });

  return router;
}
