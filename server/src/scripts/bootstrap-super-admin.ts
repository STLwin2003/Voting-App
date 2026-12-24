import { closeMongo, connectMongo } from "../config/mongo.js";
import { UserModel } from "../models/index.js";
import { normalizeAdminName, normalizeEmail } from "../services/election-rules.service.js";
import { hashPassword } from "../utils/password.js";

function required(key: string): string {
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

async function main(): Promise<void> {
  if (required("BOOTSTRAP_SUPER_ADMIN_ENABLED") !== "true") {
    throw new Error("Set BOOTSTRAP_SUPER_ADMIN_ENABLED=true to enable one-time provisioning");
  }
  const name = required("BOOTSTRAP_SUPER_ADMIN_NAME");
  const rawEmail = process.env.BOOTSTRAP_SUPER_ADMIN_EMAIL?.trim();
  const email = rawEmail ? normalizeEmail(rawEmail) : null;
  const password = required("BOOTSTRAP_SUPER_ADMIN_PASSWORD");
  if (password.length < 6 || password.length > 128) {
    throw new Error("Password must be 6-128 characters");
  }

  await connectMongo();
  await UserModel.createIndexes();
  try {
    const existing = await UserModel.exists({ role: "SUPER_ADMIN" });
    if (existing) throw new Error("A SUPER_ADMIN already exists; refusing bootstrap");

    if (email) {
      const duplicate = await UserModel.exists({ email });
      if (duplicate) throw new Error("Email already belongs to an account");
    }

    const passwordHash = await hashPassword(password);
    await UserModel.create({
      name,
      normalizedAdminName: normalizeAdminName(name),
      email,
      emailVerified: Boolean(email),
      emailVerifiedAt: email ? new Date() : null,
      rollNumber: null,
      majorId: null,
      departmentName: null,
      position: null,
      passwordHash,
      role: "SUPER_ADMIN",
      adminPermission: null,
      status: "ACTIVE",
    });
    process.stdout.write(`Initial SUPER_ADMIN created in MongoDB for ${name}${email ? ` (${email})` : ""}.\n`);
  } finally {
    await closeMongo();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Bootstrap failed"}\n`);
  process.exitCode = 1;
});
