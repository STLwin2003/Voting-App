import { Router } from "express";
import {
  createResendVotingCodesHandler,
  createSendVotingCodeEmailsHandler,
  generateVotingCodes,
  listVotingCodes,
  regenerateSingleVotingCode,
} from "../controllers/voting-code.controller.js";
import { requireAdmin, requireSuperAdmin } from "../middleware/auth.middleware.js";
import { votingCodeEmailLimiter, votingCodeLimiter } from "../middleware/rate-limit.js";
import type { OtpMailer } from "../services/mailer.service.js";

export function createVotingCodeRouter(options: { mailer?: OtpMailer } = {}) {
  const router = Router();
  const inFlightUserIds = new Set<string>();
  const sendEmails = createSendVotingCodeEmailsHandler({ ...options, inFlightUserIds });
  const resendEmails = createResendVotingCodesHandler({ ...options, inFlightUserIds });

  router.get("/", ...requireAdmin, listVotingCodes);
  router.post("/generate", ...requireSuperAdmin, votingCodeLimiter, generateVotingCodes);
  router.post(
    "/send-emails",
    ...requireSuperAdmin,
    votingCodeEmailLimiter,
    sendEmails,
  );
  router.post(
    "/resend-emails",
    ...requireSuperAdmin,
    votingCodeEmailLimiter,
    resendEmails,
  );
  router.post(
    "/:userId/regenerate",
    ...requireSuperAdmin,
    votingCodeLimiter,
    regenerateSingleVotingCode,
  );

  return router;
}
