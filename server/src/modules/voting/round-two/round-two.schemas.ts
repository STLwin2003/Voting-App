import { z } from "zod";

export const roundTwoSessionIdSchema = z.object({ sessionId: z.string().uuid() }).strict();

export const roundTwoBallotSchema = z.object({
  kingContestantId: z.string().uuid(),
  queenContestantId: z.string().uuid(),
}).strict();
