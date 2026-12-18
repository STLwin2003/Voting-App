import { z } from "zod";
import { MAX_SESSION_DURATION_SECONDS } from "../../db/schema/voting-sessions.js";

export const sessionTypeSchema = z.enum(["ROUND_1", "ROUND_2", "TIE_BREAK"]);
export const sessionStatusSchema = z.enum([
  "DRAFT",
  "READY",
  "RUNNING",
  "PAUSED",
  "COMPLETED",
  "CANCELLED",
]);

const sessionFields = {
  eventId: z.string().uuid(),
  name: z.string().trim().min(1).max(255),
  type: sessionTypeSchema,
  durationSeconds: z.number().int().min(1).max(MAX_SESSION_DURATION_SECONDS),
};

export const createSessionSchema = z.object(sessionFields).strict();
export const updateSessionSchema = z.object(sessionFields).partial().strict().refine(
  (value) => Object.keys(value).length > 0,
  { message: "At least one session field must be provided" },
);

export const sessionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(10),
  search: z.string().trim().max(100).default(""),
  type: z.union([sessionTypeSchema, z.literal("all")]).default("all"),
  status: z.union([sessionStatusSchema, z.literal("all")]).default("all"),
  event_id: z.string().uuid().optional(),
}).strict();

export const sessionIdSchema = z.string().uuid();

export type CreateSessionInput = z.infer<typeof createSessionSchema>;
export type UpdateSessionInput = z.infer<typeof updateSessionSchema>;
export type SessionListQuery = z.infer<typeof sessionListQuerySchema>;
export type SessionAction = "ready" | "start" | "pause" | "resume" | "complete" | "cancel";
