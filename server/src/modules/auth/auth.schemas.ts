import { z } from "zod";

const uuidSchema = z.string().uuid();
const rollNumberSchema = z
  .string()
  .trim()
  .min(1, "Roll number is required")
  .max(100, "Roll number is too long")
  .transform((value) => value.toUpperCase());

export const registerSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(255),
    major_id: uuidSchema,
    roll_number: rollNumberSchema,
    password: z.string().min(12, "Password must be at least 12 characters").max(128),
  })
  .strict();

export const loginSchema = z
  .object({
    roll_number: rollNumberSchema,
    password: z.string().min(1, "Password is required").max(128),
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
