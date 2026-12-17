import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDatabase } from "../../db/index.js";
import { authSessions, majors, users } from "../../db/schema/index.js";
import type {
  AuthRepository,
  NewSession,
  NewStudent,
  RotateSession,
  RotateSessionResult,
} from "./auth.types.js";

export const authRepository: AuthRepository = {
  async findActiveMajor(id) {
    const [major] = await getDatabase()
      .select({ id: majors.id, name: majors.name })
      .from(majors)
      .where(and(eq(majors.id, id), eq(majors.isActive, true)))
      .limit(1);
    return major ?? null;
  },

  async listActiveMajors() {
    return getDatabase()
      .select({ id: majors.id, name: majors.name, code: majors.code })
      .from(majors)
      .where(eq(majors.isActive, true))
      .orderBy(asc(majors.name));
  },

  async findUserByRollNumber(rollNumber) {
    const [user] = await getDatabase()
      .select()
      .from(users)
      .where(eq(users.rollNumber, rollNumber))
      .limit(1);
    return user ?? null;
  },

  async findUserById(id) {
    const [user] = await getDatabase()
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return user ?? null;
  },

  async createStudent(input: NewStudent) {
    const [user] = await getDatabase()
      .insert(users)
      .values({
        ...input,
        role: "STUDENT",
        status: "ACTIVE",
      })
      .returning();
    if (!user) throw new Error("Student insert returned no row");
    return user;
  },

  async createSession(input: NewSession) {
    await getDatabase().insert(authSessions).values(input);
  },

  async rotateSession(input: RotateSession): Promise<RotateSessionResult> {
    return getDatabase().transaction(async (transaction) => {
      const [session] = await transaction
        .select()
        .from(authSessions)
        .where(eq(authSessions.refreshTokenHash, input.refreshTokenHash))
        .for("update");

      if (!session) return { kind: "missing" };

      if (session.revokedAt) {
        await transaction
          .update(authSessions)
          .set({ revokedAt: input.now })
          .where(
            and(
              eq(authSessions.familyId, session.familyId),
              isNull(authSessions.revokedAt),
            ),
          );
        return { kind: "reused" };
      }

      if (session.expiresAt <= input.now) {
        await transaction
          .update(authSessions)
          .set({ revokedAt: input.now })
          .where(eq(authSessions.id, session.id));
        return { kind: "expired" };
      }

      const [user] = await transaction
        .select()
        .from(users)
        .where(eq(users.id, session.userId))
        .for("update");

      if (!user || user.status !== "ACTIVE") {
        await transaction
          .update(authSessions)
          .set({ revokedAt: input.now })
          .where(
            and(
              eq(authSessions.familyId, session.familyId),
              isNull(authSessions.revokedAt),
            ),
          );
        return { kind: "inactive" };
      }

      await transaction
        .update(authSessions)
        .set({ revokedAt: input.now, lastUsedAt: input.now })
        .where(
          and(
            eq(authSessions.id, session.id),
            isNull(authSessions.revokedAt),
          ),
        );
      await transaction.insert(authSessions).values({
        userId: user.id,
        familyId: session.familyId,
        refreshTokenHash: input.newRefreshTokenHash,
        expiresAt: input.expiresAt,
      });

      return { kind: "rotated", user };
    });
  },

  async revokeSession(refreshTokenHash, revokedAt) {
    await getDatabase().transaction(async (transaction) => {
      const [session] = await transaction
        .select()
        .from(authSessions)
        .where(eq(authSessions.refreshTokenHash, refreshTokenHash))
        .for("update");
      if (!session) return;

      await transaction
        .update(authSessions)
        .set({ revokedAt })
        .where(
          and(
            eq(authSessions.familyId, session.familyId),
            isNull(authSessions.revokedAt),
          ),
        );
    });
  },
};

export function newSessionFamilyId(): string {
  return randomUUID();
}

export type { UserRecord } from "./auth.types.js";
