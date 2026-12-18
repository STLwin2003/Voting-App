import { Router } from "express";
import type { RequestHandler } from "express";
import type { AuthEnvironment } from "../../config/env.js";
import { parseAuthEnvironment } from "../../config/env.js";
import { createAuthenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import type { AuthRepository } from "../auth/auth.types.js";
import { authRepository } from "../auth/auth.repository.js";
import { HttpError } from "../../utils/http-error.js";
import type { SessionRepository } from "./sessions.repository.js";
import { sessionRepository } from "./sessions.repository.js";
import { SessionService } from "./sessions.service.js";
import {
  createSessionSchema,
  sessionIdSchema,
  sessionListQuerySchema,
  updateSessionSchema,
} from "./sessions.schemas.js";
import type { SessionAction } from "./sessions.schemas.js";

export interface SessionsRouterOptions {
  repository?: SessionRepository;
  service?: SessionService;
  authRepository?: AuthRepository;
  getConfig?: () => AuthEnvironment;
}

function adminOnly(repository: AuthRepository, getConfig: () => AuthEnvironment): RequestHandler[] {
  return [createAuthenticate(repository, getConfig), authorize("ADMIN", "SUPER_ADMIN")];
}

function validationMessage(issues: Array<{ path: PropertyKey[]; message: string }>): string {
  return issues
    .map((issue) => `${issue.path.map(String).join(".") || "request"}: ${issue.message}`)
    .join("; ");
}

export function createSessionsRouter(options: SessionsRouterOptions = {}): ReturnType<typeof Router> {
  const router = Router();
  const authRepo = options.authRepository ?? authRepository;
  const getConfig = options.getConfig ?? parseAuthEnvironment;
  const service = options.service ?? new SessionService(options.repository ?? sessionRepository);
  const admin = adminOnly(authRepo, getConfig);

  router.get("/events", ...admin, async (_request, response) => {
    response.status(200).json({ success: true, events: await service.listEvents() });
  });

  router.get("/", ...admin, async (request, response) => {
    const parsed = sessionListQuerySchema.safeParse(request.query);
    if (!parsed.success) throw new HttpError(400, validationMessage(parsed.error.issues));
    const result = await service.list(parsed.data);
    response.status(200).json({
      success: true,
      sessions: result.sessions,
      pagination: {
        page: parsed.data.page,
        pageSize: parsed.data.page_size,
        total: result.total,
        totalPages: Math.ceil(result.total / parsed.data.page_size),
      },
    });
  });

  router.post("/", ...admin, async (request, response) => {
    const parsed = createSessionSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, validationMessage(parsed.error.issues));
    const session = await service.create(parsed.data);
    response.status(201).json({ success: true, session });
  });

  router.get("/:id", ...admin, async (request, response) => {
    const parsedId = sessionIdSchema.safeParse(request.params.id);
    if (!parsedId.success) throw new HttpError(400, "Session ID must be a UUID");
    response.status(200).json({ success: true, session: await service.get(parsedId.data) });
  });

  router.patch("/:id", ...admin, async (request, response) => {
    const parsedId = sessionIdSchema.safeParse(request.params.id);
    if (!parsedId.success) throw new HttpError(400, "Session ID must be a UUID");
    const parsed = updateSessionSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, validationMessage(parsed.error.issues));
    response.status(200).json({ success: true, session: await service.update(parsedId.data, parsed.data) });
  });

  const actions: SessionAction[] = ["ready", "start", "pause", "resume", "complete", "cancel"];
  for (const action of actions) {
    router.post(`/:id/${action}`, ...admin, async (request, response) => {
      const parsedId = sessionIdSchema.safeParse(request.params.id);
      if (!parsedId.success) throw new HttpError(400, "Session ID must be a UUID");
      const session = await service.transition(parsedId.data, action);
      response.status(200).json({ success: true, session });
    });
  }

  return router;
}
