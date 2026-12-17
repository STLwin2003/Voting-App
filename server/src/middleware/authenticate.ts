import { jwtVerify } from "jose";
import type { RequestHandler } from "express";
import type { AuthEnvironment } from "../config/env.js";
import type { AuthRepository } from "../modules/auth/auth.types.js";
import { toSafeUser } from "../modules/auth/auth.types.js";

const unauthorizedBody = {
  success: false,
  message: "Authentication required",
};

export function createAuthenticate(
  repository: AuthRepository,
  getConfig: () => AuthEnvironment,
): RequestHandler {
  return async (request, response, next) => {
    const authorization = request.header("authorization");
    if (!authorization?.startsWith("Bearer ")) {
      response.status(401).json(unauthorizedBody);
      return;
    }

    const config = getConfig();
    let userId: string | undefined;
    try {
      const verified = await jwtVerify(
        authorization.slice("Bearer ".length),
        new TextEncoder().encode(config.jwtAccessSecret),
        { issuer: config.jwtIssuer, audience: config.jwtAudience },
      );
      userId = verified.payload.sub;
    } catch {
      response.status(401).json(unauthorizedBody);
      return;
    }

    if (!userId) {
      response.status(401).json(unauthorizedBody);
      return;
    }

    try {
      const user = await repository.findUserById(userId);
      if (!user || user.status !== "ACTIVE") {
        response.status(401).json(unauthorizedBody);
        return;
      }
      request.authUser = toSafeUser(user);
      next();
    } catch (error: unknown) {
      next(error);
    }
  };
}
