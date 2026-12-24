import { createServer } from "node:http";
import mongoose from "mongoose";
import { app } from "./app.js";
import { env, parseAuthEnvironment } from "./config/env.js";
import {
  closeMongo,
  connectMongo,
  getSmtpConfigIssues,
  parseOptionalSmtpEnvironment,
} from "./config/mongo.js";
import {
  ActivityLogModel,
  AuthSessionModel,
  BallotModel,
  ContestantModel,
  ElectionControlModel,
  MajorModel,
  OtpTokenModel,
  ParticipationModel,
  ResultScopeModel,
  StudentRecordModel,
  SystemSettingsModel,
  TieOverrideAuditModel,
  UserModel,
  VotingCodeModel,
  VotingCodeUsageModel,
  VotingEventModel,
  VotingHistoryModel,
  VotingSessionModel,
} from "./models/index.js";
import { sweepExpiredEvents } from "./services/event-expiration.service.js";
import {
  closeSocketServer,
  emitElectionUpdated,
  initSocketServer,
} from "./realtime/socket.js";

let shuttingDown = false;
let expirySweepTimer: NodeJS.Timeout | null = null;
let sweeping = false;

const server = createServer(app);
initSocketServer(server);

async function ensureAllIndexes(): Promise<void> {
  await Promise.all([
    UserModel.createIndexes(),
    AuthSessionModel.createIndexes(),
    OtpTokenModel.createIndexes(),
    MajorModel.createIndexes(),
    ContestantModel.createIndexes(),
    VotingEventModel.createIndexes(),
    VotingSessionModel.createIndexes(),
    ParticipationModel.createIndexes(),
    BallotModel.createIndexes(),
    ResultScopeModel.createIndexes(),
    StudentRecordModel.createIndexes(),
    TieOverrideAuditModel.createIndexes(),
    SystemSettingsModel.createIndexes(),
    ElectionControlModel.createIndexes(),
    ActivityLogModel.createIndexes(),
    VotingCodeModel.createIndexes(),
    VotingCodeUsageModel.createIndexes(),
    VotingHistoryModel.createIndexes(),
  ]);
}

async function sweepExpiredSessions(): Promise<void> {
  if (sweeping || mongoose.connection.readyState !== 1) return;
  sweeping = true;
  try {
    const now = new Date();
    const expiredEventsResult = await sweepExpiredEvents(now);
    if (expiredEventsResult.expiredEventsCount > 0 || expiredEventsResult.deletedCodesCount > 0) {
      console.info(
        `Expired event sweep: completed ${expiredEventsResult.expiredEventsCount} event(s), deleted ${expiredEventsResult.deletedCodesCount} OTP code(s)`,
      );
    }
    const expired = await VotingSessionModel.find(
      { status: "RUNNING", deadlineAt: { $lte: now } },
      { _id: 1, eventId: 1, name: 1 },
    ).lean();
    for (const sess of expired) {
      const updated = await VotingSessionModel.findOneAndUpdate(
        { _id: sess._id, status: "RUNNING", deadlineAt: { $lte: now } },
        {
          $set: {
            status: "COMPLETED",
            completedAt: now,
            deadlineAt: null,
            remainingMs: null,
          },
        },
        { new: true },
      );
      if (!updated) continue;
      await ElectionControlModel.updateOne(
        { _id: "singleton", activeSessionId: sess._id },
        { $set: { activeMode: null, activeEventId: null, activeSessionId: null, lockedAt: null } },
      );
      await ActivityLogModel.create({
        kind: "SESSION_COMPLETE",
        title: `Session completed: ${sess.name}`,
        subtitle: "Automatically closed when timer expired",
        sessionId: sess._id,
        at: now,
      });
      emitElectionUpdated("session_completed", {
        sessionId: sess._id.toString(),
        eventId: sess.eventId.toString(),
      });
    }
  } catch (error) {
    console.warn("Expired session sweep failed:", error);
  } finally {
    sweeping = false;
  }
}

async function start(): Promise<void> {
  parseAuthEnvironment();
  if (process.env.MONGODB_URI?.trim()) {
    await connectMongo();
    await ensureAllIndexes();
    console.info("Connected to MongoDB via Mongoose (all indexes synced)");
    expirySweepTimer = setInterval(() => void sweepExpiredSessions(), 15_000);
    expirySweepTimer.unref();
    void sweepExpiredSessions();
  } else {
    console.warn("MONGODB_URI is not set; starting API without an active MongoDB connection");
  }
  const smtpIssues = getSmtpConfigIssues();
  if (smtpIssues.length > 0) {
    console.warn(`SMTP email delivery is partially configured (invalid/missing: ${smtpIssues.join(", ")})`);
  } else if (parseOptionalSmtpEnvironment()) {
    console.info("SMTP email delivery enabled (Nodemailer)");
  } else {
    console.info("SMTP email delivery disabled (set SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM to enable)");
  }
  server.listen(env.port, () => {
    console.info(`University Voting System API (MVC / MongoDB / Socket.IO) listening on port ${env.port}`);
  });
}

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  if (expirySweepTimer) {
    clearInterval(expirySweepTimer);
    expirySweepTimer = null;
  }
  console.info(`${signal} received; closing HTTP and Socket.IO servers`);
  const timeout = setTimeout(() => {
    console.error("Graceful shutdown timed out");
    process.exit(1);
  }, 10_000);
  timeout.unref();

  void closeSocketServer()
    .catch(() => undefined)
    .finally(() => {
      server.close((error) => {
        clearTimeout(timeout);
        void closeMongo()
          .then(() => {
            if (error) {
              console.error("Error while closing HTTP server", error);
              process.exitCode = 1;
            } else {
              process.exitCode = 0;
            }
          })
          .catch(() => {
            console.error("Error while closing MongoDB connection");
            process.exitCode = 1;
          });
      });
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

void start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed to start API server");
  process.exit(1);
});
