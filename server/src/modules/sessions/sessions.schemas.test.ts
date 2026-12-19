import { describe, expect, it } from "vitest";
import { createSessionSchema } from "./sessions.schemas.js";

const validRoundTwo = {
  eventId: "04cf41cb-eef5-4260-8f36-df4c44772c59",
  name: "Overall Final",
  type: "ROUND_2",
  durationSeconds: 300,
  sourceRoundOneSessionId: "fc5ff8c6-dc36-4cbf-9f4e-7ef22e438c54",
};

describe("Round 2 source assignment schema", () => {
  it("requires a source session for Round 2 creation", () => {
    const missingSource = Object.fromEntries(Object.entries(validRoundTwo)
      .filter(([key]) => key !== "sourceRoundOneSessionId"));
    expect(createSessionSchema.safeParse(missingSource).success).toBe(false);
  });

  it("accepts an explicitly selected source and rejects source assignment for Round 1", () => {
    expect(createSessionSchema.safeParse(validRoundTwo).success).toBe(true);
    expect(createSessionSchema.safeParse({ ...validRoundTwo, type: "ROUND_1" }).success).toBe(false);
  });
});
