import { Router } from "express";
import { createAuthController, type AuthControllerOptions } from "../controllers/auth.controller.js";
import { createMongoAuthenticate } from "../middleware/auth.middleware.js";

export function createAuthRouter(options: AuthControllerOptions = {}) {
  const router = Router();
  const controller = createAuthController(options);
  const authenticate = createMongoAuthenticate(controller.getConfig);

  router.post("/register", controller.register);
  router.post("/login", controller.login);
  router.post("/admin/login", controller.adminLogin);
  router.post("/refresh", controller.refresh);
  router.post("/logout", controller.logout);
  router.get("/me", authenticate, controller.me);
  router.post("/send-verification-otp", controller.sendVerificationOtp);
  router.post("/forgot-password", controller.forgotPassword);
  router.post("/verify-otp", controller.verifyOtp);
  router.post("/reset-password", controller.resetPassword);

  return router;
}
