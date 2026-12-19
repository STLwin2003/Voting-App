import { z } from "zod";

export const roundOneIdsSchema = z.object({ sessionId: z.string().uuid(), majorId: z.string().uuid().optional() }).strict();
export const roundOneSessionIdSchema = z.object({ sessionId: z.string().uuid() }).strict();
export const roundOneBallotSchema = z.object({
  kingBibNumber: z.string().trim().min(1).max(100),
  queenBibNumber: z.string().trim().min(1).max(100),
}).strict();
