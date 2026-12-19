import { z } from "zod";

export const roundTwoSessionIdSchema = z.object({ sessionId: z.string().uuid() }).strict();
