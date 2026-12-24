import type { Server as HttpServer } from "node:http";
import { jwtVerify } from "jose";
import { Server, type Socket } from "socket.io";
import { env, parseAuthEnvironment } from "../config/env.js";
import { UserModel, type AppRole, type IUser } from "../models/index.js";

export interface ElectionUpdatePayload {
  reason:
    | "event_created"
    | "event_updated"
    | "event_started"
    | "event_completed"
    | "event_deleted"
    | "session_created"
    | "session_started"
    | "session_paused"
    | "session_resumed"
    | "session_completed"
    | "session_cancelled"
    | "session_reset"
    | "session_deleted"
    | "settings_updated"
    | "winner_confirmed"
    | "tie_resolved";
  sessionId?: string | null;
  eventId?: string | null;
  at: string;
}

export interface VotesUpdatePayload {
  sessionId: string;
  at: string;
}

interface SocketUserData {
  userId: string;
  role: AppRole;
}

let io: Server | null = null;
let cachedKey: { raw: string; issuer: string; audience: string; key: Uint8Array } | null = null;

function getJwtConfig() {
  const cfg = parseAuthEnvironment();
  if (
    !cachedKey ||
    cachedKey.raw !== cfg.jwtAccessSecret ||
    cachedKey.issuer !== cfg.jwtIssuer ||
    cachedKey.audience !== cfg.jwtAudience
  ) {
    cachedKey = {
      raw: cfg.jwtAccessSecret,
      issuer: cfg.jwtIssuer,
      audience: cfg.jwtAudience,
      key: new TextEncoder().encode(cfg.jwtAccessSecret),
    };
  }
  return cachedKey;
}

function extractToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === "string" && authToken.trim()) {
    return authToken.trim();
  }
  const header = socket.handshake.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    const value = header.slice("Bearer ".length).trim();
    return value || null;
  }
  return null;
}

export function initSocketServer(httpServer: HttpServer): Server {
  if (io) return io;

  const instance = new Server(httpServer, {
    cors: {
      origin: env.corsOrigins,
      credentials: true,
    },
    transports: ["websocket", "polling"],
    pingInterval: 25_000,
    pingTimeout: 20_000,
    maxHttpBufferSize: 16 * 1024,
  });

  instance.use((socket, next) => {
    void (async () => {
      try {
        const token = extractToken(socket);
        if (!token) {
          next(new Error("Authentication required"));
          return;
        }
        const cfg = getJwtConfig();
        const { payload } = await jwtVerify(token, cfg.key, {
          issuer: cfg.issuer,
          audience: cfg.audience,
        });
        if (!payload.sub) {
          next(new Error("Invalid access token"));
          return;
        }
        const user = await UserModel.findById(payload.sub)
          .select({ role: 1, status: 1 })
          .lean<Pick<IUser, "_id" | "role" | "status"> | null>();
        if (!user || user.status !== "ACTIVE") {
          next(new Error("Account inactive"));
          return;
        }
        socket.data.user = {
          userId: user._id.toString(),
          role: user.role,
        } satisfies SocketUserData;
        next();
      } catch {
        next(new Error("Invalid or expired access token"));
      }
    })();
  });

  instance.on("connection", (socket) => {
    const user = socket.data.user as SocketUserData | undefined;
    if (!user) {
      socket.disconnect(true);
      return;
    }
    if (user.role === "ADMIN" || user.role === "SUPER_ADMIN") {
      void socket.join("admins");
    } else {
      void socket.join("voters");
    }
  });

  io = instance;
  return instance;
}

export function emitElectionUpdated(
  reason: ElectionUpdatePayload["reason"],
  meta: { sessionId?: string | null; eventId?: string | null } = {},
): void {
  if (!io) return;
  const payload: ElectionUpdatePayload = {
    reason,
    ...(meta.sessionId !== undefined ? { sessionId: meta.sessionId } : {}),
    ...(meta.eventId !== undefined ? { eventId: meta.eventId } : {}),
    at: new Date().toISOString(),
  };
  // Both admins and voters may refresh their own session visibility/status.
  io.to("admins").to("voters").emit("election:updated", payload);
}

export function emitVotesUpdated(sessionId: string): void {
  if (!io) return;
  const payload: VotesUpdatePayload = {
    sessionId,
    at: new Date().toISOString(),
  };
  // Strictly aggregate notification to admins only — never emit voter identity or counts to voters.
  io.to("admins").emit("votes:updated", payload);
}

export async function closeSocketServer(): Promise<void> {
  if (!io) return;
  const instance = io;
  io = null;
  await new Promise<void>((resolve) => {
    instance.close(() => resolve());
  });
}
