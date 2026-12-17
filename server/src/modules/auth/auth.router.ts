import { Router, type Request } from "express";
import { rateLimit } from "express-rate-limit";
import { env, parseAuthEnvironment } from "../../config/env.js";
import { createAuthenticate } from "../../middleware/authenticate.js";
import { HttpError } from "../../utils/http-error.js";
import { authRepository } from "./auth.repository.js";
import { loginSchema, registerSchema } from "./auth.schemas.js";
import { AuthService } from "./auth.service.js";
import { ttlToMilliseconds } from "./auth.service.js";
import type {
  AuthRepository,
  AuthServiceDependencies,
} from "./auth.types.js";
import type { AuthEnvironment } from "../../config/env.js";
import { hashPassword, verifyPassword } from "./password.js";

export interface AuthRouterOptions {
  repository?: AuthRepository;
  service?: AuthService;
  getConfig?: () => AuthEnvironment;
}

function defaultService(
  repository: AuthRepository,
  getConfig: () => AuthEnvironment,
): AuthService {
  const dependencies: AuthServiceDependencies = {
    repository,
    getConfig,
    hashPassword,
    verifyPassword,
  };
  return new AuthService(dependencies);
}

function validationMessage(
  issues: Array<{ path: PropertyKey[]; message: string }>,
): string {
  return issues
    .map((issue) => `${issue.path.map(String).join(".") || "body"}: ${issue.message}`)
    .join("; ");
}

function cookieOptions(config: AuthEnvironment, maxAge?: number) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: "/api/v1/auth",
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
    ...(maxAge === undefined ? {} : { maxAge }),
  };
}

function requireAllowedOrigin(
  request: Request,
): void {
  const origin = request.get("origin");
  if (origin && !env.corsOrigins.includes(origin)) {
    throw new HttpError(403, "Request origin is not allowed");
  }
}

export function createAuthRouter(options: AuthRouterOptions = {}): ReturnType<typeof Router> {
  const repository = options.repository ?? authRepository;
  const getConfig = options.getConfig ?? parseAuthEnvironment;
  const service = options.service ?? defaultService(repository, getConfig);
  const router = Router();
  const loginRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Too many login attempts" },
  });
  const authenticate = createAuthenticate(repository, getConfig);

  router.post("/register", async (request, response) => {
    requireAllowedOrigin(request);
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({
        success: false,
        message: validationMessage(parsed.error.issues),
      });
      return;
    }
    const user = await service.register(parsed.data);
    response.status(201).json({ success: true, user });
  });

  router.post("/login", loginRateLimit, async (request, response) => {
    requireAllowedOrigin(request);
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({
        success: false,
        message: validationMessage(parsed.error.issues),
      });
      return;
    }
    const result = await service.login(parsed.data);
    const config = getConfig();
    response.cookie(
      config.cookieName,
      result.refreshToken,
      cookieOptions(config, ttlToMilliseconds(config.refreshTokenTtl)),
    );
    response.status(200).json({
      success: true,
      accessToken: result.accessToken,
      user: result.user,
    });
  });

  router.post("/refresh", async (request, response) => {
    requireAllowedOrigin(request);
    const config = getConfig();
    const token = request.cookies?.[config.cookieName];
    if (typeof token !== "string" || token.length === 0) {
      throw new HttpError(401, "Invalid or expired refresh session");
    }
    const result = await service.refresh(token);
    response.cookie(
      config.cookieName,
      result.refreshToken,
      cookieOptions(config, ttlToMilliseconds(config.refreshTokenTtl)),
    );
    response.status(200).json({
      success: true,
      accessToken: result.accessToken,
      user: result.user,
    });
  });

  router.post("/logout", async (request, response) => {
    requireAllowedOrigin(request);
    const config = getConfig();
    const token = request.cookies?.[config.cookieName];
    await service.logout(typeof token === "string" ? token : undefined);
    response.clearCookie(config.cookieName, cookieOptions(config));
    response.status(200).json({ success: true, message: "Logged out" });
  });

  router.get("/me", authenticate, async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) throw new HttpError(401, "Authentication required");
    const user = await service.getCurrentUser(userId);
    response.status(200).json({ success: true, user });
  });

  return router;
}
