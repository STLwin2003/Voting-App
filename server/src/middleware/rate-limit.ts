import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";

const skipInTest = () => env.nodeEnv === "test";

export const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: skipInTest,
  message: {
    success: false,
    message: "Too many requests. Please slow down and try again shortly.",
  },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 40,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: skipInTest,
  message: {
    success: false,
    message: "Too many authentication attempts. Please wait a few minutes and try again.",
  },
});

export const otpLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: skipInTest,
  message: {
    success: false,
    message: "Too many verification code requests. Please wait before trying again.",
  },
});

export const ballotLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: skipInTest,
  keyGenerator: (req) => {
    if (req.mongoUser?.id) return `user:${req.mongoUser.id}`;
    return ipKeyGenerator(req.ip ?? "127.0.0.1");
  },
  message: {
    success: false,
    message: "Too many ballot submission attempts. Please wait a moment.",
  },
});

export const votingCodeLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: skipInTest,
  keyGenerator: (req) => {
    if (req.mongoUser?.id) return `admin:${req.mongoUser.id}`;
    return ipKeyGenerator(req.ip ?? "127.0.0.1");
  },
  message: {
    success: false,
    message: "Too many voting code generation requests. Please wait a moment.",
  },
});

export const votingCodeEmailLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: skipInTest,
  keyGenerator: (req) => {
    if (req.mongoUser?.id) return `admin-email:${req.mongoUser.id}`;
    return ipKeyGenerator(req.ip ?? "127.0.0.1");
  },
  message: {
    success: false,
    message: "Too many voting code email batches. Please wait a moment before continuing.",
  },
});
