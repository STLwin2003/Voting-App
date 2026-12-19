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

export const createSessionSchema = z.object({
  ...sessionFields,
  sourceRoundOneSessionId: z.string().uuid().optional(),
}).strict().superRefine((value, context) => {
  if (value.type === "TIE_BREAK") {
    context.addIssue({ code: "custom", path: ["type"], message: "Tie-break sessions must be created from an unresolved Round 1 tie" });
  }
  if (value.type === "ROUND_2" && !value.sourceRoundOneSessionId) {
    context.addIssue({ code: "custom", path: ["sourceRoundOneSessionId"], message: "A completed Round 1 source session is required for Round 2" });
  }
  if (value.type !== "ROUND_2" && value.sourceRoundOneSessionId) {
    context.addIssue({ code: "custom", path: ["sourceRoundOneSessionId"], message: "A source session can only be assigned to Round 2" });
  }
});
export const updateSessionSchema = z.object({
  ...sessionFields,
  sourceRoundOneSessionId: z.string().uuid().optional(),
}).partial().strict().refine(
  (value) => Object.keys(value).length > 0,
  { message: "At least one session field must be provided" },
).refine((value) => value.type !== "TIE_BREAK", {
  path: ["type"], message: "Tie-break session type cannot be assigned through general session editing",
});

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
