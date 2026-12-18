import { z } from "zod";

export const normalizedContestantSchema = z
  .object({
    bibNumber: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(255),
    majorId: z.string().uuid(),
    category: z.enum(["KING", "QUEEN"]),
  })
  .strict();

export const normalizedContestantBatchSchema = z
  .array(normalizedContestantSchema)
  .min(1)
  .max(5_000);

export const contestantListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    page_size: z.coerce.number().int().min(1).max(100).default(10),
    search: z.string().trim().max(100).default(""),
    category: z.enum(["all", "KING", "QUEEN"]).default("all"),
  })
  .strict();

export const confirmImportSchema = z
  .object({
    batchId: z.string().min(40).max(50).regex(/^[A-Za-z0-9_-]+$/),
  })
  .strict();

export type ContestantListQuery = z.infer<typeof contestantListQuerySchema>;
