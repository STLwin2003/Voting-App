import { z } from "zod";

export const roundOneResultSessionParamsSchema = z.object({
  sessionId: z.string().uuid(),
}).strict();

export const roundOneResultScopeParamsSchema = roundOneResultSessionParamsSchema.extend({
  majorId: z.string().uuid(),
  category: z.enum(["KING", "QUEEN"]),
}).strict();

export const roundOneWinnerConfirmSchema = z.object({
  contestantId: z.string().uuid(),
}).strict();
