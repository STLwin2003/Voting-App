import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { HttpError } from "../../utils/http-error.js";
import { toSafeUser } from "./auth.types.js";
import type {
  AuthServiceDependencies,
  NewSession,
  RotateSessionResult,
  SafeUser,
} from "./auth.types.js";
import type { LoginInput, RegisterInput } from "./auth.schemas.js";

export function normalizeRollNumber(rollNumber: string): string {
  return rollNumber.trim().toUpperCase();
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function ttlToMilliseconds(ttl: string): number {
  const match = /^(\d+)([smhd])$/.exec(ttl);
  const amount = Number(match?.[1]);
  const unit = match?.[2];
  const multiplier =
    unit === "s"
      ? 1_000
      : unit === "m"
        ? 60_000
        : unit === "h"
          ? 3_600_000
          : unit === "d"
            ? 86_400_000
            : 0;
  if (!Number.isSafeInteger(amount) || amount < 1 || multiplier === 0) {
    throw new Error("Invalid token lifetime configuration");
  }
  const milliseconds = amount * multiplier;
  if (!Number.isSafeInteger(milliseconds)) {
    throw new Error("Invalid token lifetime configuration");
  }
  return milliseconds;
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

export class AuthService {
  constructor(private readonly dependencies: AuthServiceDependencies) {}

  async register(input: RegisterInput): Promise<SafeUser> {
    const major = await this.dependencies.repository.findActiveMajor(
      input.major_id,
    );
    if (!major) throw new HttpError(400, "Select an active major");

    const passwordHash = await this.dependencies.hashPassword(input.password);
    try {
      const user = await this.dependencies.repository.createStudent({
        name: input.name.trim(),
        majorId: major.id,
        rollNumber: normalizeRollNumber(input.roll_number),
        passwordHash,
      });
      return toSafeUser(user);
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new HttpError(409, "An account with this roll number already exists");
      }
      throw error;
    }
  }

  async login(
    input: LoginInput,
  ): Promise<{ accessToken: string; refreshToken: string; user: SafeUser }> {
    const user = await this.dependencies.repository.findUserByRollNumber(
      normalizeRollNumber(input.roll_number),
    );
    if (!user) {
      await this.dependencies.hashPassword(input.password);
      throw this.invalidCredentials();
    }

    const passwordIsValid = await this.dependencies.verifyPassword(
      input.password,
      user.passwordHash,
    );
    if (!passwordIsValid || user.status !== "ACTIVE") {
      throw this.invalidCredentials();
    }

    const now = this.getNow();
    const config = this.dependencies.getConfig();
    const refreshToken = this.createRefreshToken();
    const session: NewSession = {
      userId: user.id,
      familyId: randomUUID(),
      refreshTokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(now.getTime() + ttlToMilliseconds(config.refreshTokenTtl)),
    };
    await this.dependencies.repository.createSession(session);

    return {
      accessToken: await this.createAccessToken(user.id),
      refreshToken,
      user: toSafeUser(user),
    };
  }

  async refresh(
    token: string,
  ): Promise<{ accessToken: string; refreshToken: string; user: SafeUser }> {
    const now = this.getNow();
    const config = this.dependencies.getConfig();
    const newRefreshToken = this.createRefreshToken();
    const result: RotateSessionResult =
      await this.dependencies.repository.rotateSession({
        refreshTokenHash: hashRefreshToken(token),
        newRefreshTokenHash: hashRefreshToken(newRefreshToken),
        expiresAt: new Date(
          now.getTime() + ttlToMilliseconds(config.refreshTokenTtl),
        ),
        now,
      });

    if (result.kind !== "rotated") {
      throw new HttpError(401, "Invalid or expired refresh session");
    }

    return {
      accessToken: await this.createAccessToken(result.user.id),
      refreshToken: newRefreshToken,
      user: toSafeUser(result.user),
    };
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.dependencies.repository.revokeSession(
      hashRefreshToken(token),
      this.getNow(),
    );
  }

  async getCurrentUser(userId: string): Promise<SafeUser> {
    const user = await this.dependencies.repository.findUserById(userId);
    if (!user || user.status !== "ACTIVE") {
      throw new HttpError(401, "Authentication required");
    }
    return toSafeUser(user);
  }

  private async createAccessToken(userId: string): Promise<string> {
    const config = this.dependencies.getConfig();
    return new SignJWT({})
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(userId)
      .setIssuer(config.jwtIssuer)
      .setAudience(config.jwtAudience)
      .setIssuedAt()
      .setExpirationTime(config.accessTokenTtl)
      .sign(new TextEncoder().encode(config.jwtAccessSecret));
  }

  private createRefreshToken(): string {
    return (
      this.dependencies.createRefreshToken?.() ??
      randomBytes(32).toString("base64url")
    );
  }

  private getNow(): Date {
    return this.dependencies.now?.() ?? new Date();
  }

  private invalidCredentials(): HttpError {
    return new HttpError(401, "Invalid roll number or password");
  }
}
