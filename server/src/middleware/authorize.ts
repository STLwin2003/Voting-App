import type { RequestHandler } from "express";
import type { AuthRole } from "../modules/auth/auth.types.js";

export function authorize(...allowedRoles: AuthRole[]): RequestHandler {
  return (request, response, next) => {
    if (!request.authUser) {
      response.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    if (!allowedRoles.includes(request.authUser.role)) {
      response.status(403).json({
        success: false,
        message: "You are not authorized to access this resource",
      });
      return;
    }

    next();
  };
}
