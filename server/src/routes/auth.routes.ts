import { Router } from "express";
import { createAuthController, type AuthControllerOptions } from "../controllers/auth.controller.js";
import { createMongoAuthenticate } from "../middleware/auth.middleware.js";
import { authLimiter, otpLimiter } from "../middleware/rate-limit.js";

export function createAuthRouter(options: AuthControllerOptions = {}) {
  const router = Router();
  const controller = createAuthController(options);
  const authenticate = createMongoAuthenticate(controller.getConfig);

  router.post("/register", authLimiter, controller.register);
  router.post("/login", authLimiter, controller.login);
  router.get("/teachers", controller.listLoginTeachers);
  router.post("/teacher/login", authLimiter, controller.teacherLogin);
  router.post("/admin/login", authLimiter, controller.adminLogin);
  router.post("/refresh", authLimiter, controller.refresh);
  router.post("/logout", controller.logout);
  router.get("/me", authenticate, controller.me);
  router.post("/forgot-password", otpLimiter, controller.forgotPassword);
  router.post("/verify-otp", otpLimiter, controller.verifyOtp);
  router.post("/reset-password", otpLimiter, controller.resetPassword);

  return router;
}
