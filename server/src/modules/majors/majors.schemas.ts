import { z } from "zod";

const normalizedName = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "Major name is required")
      .max(255, "Major name must be 255 characters or fewer")
      .refine(
        (value) =>
          Array.from(value).every((character) => {
            const codePoint = character.codePointAt(0);
            return codePoint !== undefined && codePoint > 31 && codePoint !== 127;
          }),
        {
        message: "Major name contains invalid characters",
        },
      ),
  );

const normalizedCode = z
  .string()
  .transform((value) => value.trim().toUpperCase())
  .pipe(
    z
      .string()
      .min(1, "Major code is required")
      .max(50, "Major code must be 50 characters or fewer")
      .regex(/^[A-Z0-9][A-Z0-9_-]*$/, "Use letters, numbers, hyphens, or underscores"),
  );

export const majorIdSchema = z.string().uuid();

export const createMajorSchema = z
  .object({
    name: normalizedName,
    code: normalizedCode,
  })
  .strict();

export const updateMajorSchema = createMajorSchema;

export const setMajorStatusSchema = z
  .object({ is_active: z.boolean() })
  .strict();

export const listMajorsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    page_size: z.coerce.number().int().min(1).max(100).default(10),
    search: z.string().trim().max(100).default(""),
    status: z.enum(["all", "active", "inactive"]).default("all"),
  })
  .strict();

export type MajorInput = z.infer<typeof createMajorSchema>;
export type MajorListQuery = z.infer<typeof listMajorsQuerySchema>;
