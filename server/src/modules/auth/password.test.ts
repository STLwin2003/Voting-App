import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password.js";

describe("Argon2id password hashing", () => {
  it("stores an Argon2id hash and verifies the password", async () => {
    const password = "a-strong-test-passphrase";
    const hash = await hashPassword(password);

    expect(hash.startsWith("$argon2id$")).toBe(true);
    await expect(verifyPassword(password, hash)).resolves.toBe(true);
    await expect(verifyPassword("wrong-password", hash)).resolves.toBe(false);
  });
});
