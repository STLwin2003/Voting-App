import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  ActivityLogModel,
  MajorModel,
  UserModel,
  VotingCodeModel,
  VotingCodeUsageModel,
  VotingEventModel,
  type IMajor,
  type IUser,
  type IVotingCode,
  type IVotingEvent,
} from "../models/index.js";
import {
  isMongoDuplicateError,
  normalizeEmail,
} from "../services/election-rules.service.js";
import {
  assertEventActiveForOtp,
  completeEventAndPurgeCodes,
  isEventEligibleForOtp,
} from "../services/event-expiration.service.js";
import { createSmtpMailer, type OtpMailer } from "../services/mailer.service.js";
import {
  extractDuplicateKeyField,
  formatVotingCode,
  generatePlainVotingCode,
  hashVotingCode,
  isValidVotingCodeFormat,
  normalizeVotingCode,
  verifyVotingCodeHash,
} from "../services/voting-code.service.js";
import { HttpError } from "../utils/http-error.js";

const generateSchema = z
  .object({
    eventId: z.string().trim().min(1, "Select a voting event"),
    mode: z
      .enum(["missing", "regenerate_all", "regenerate_failed", "regenerate_pending"])
      .default("missing"),
  })
  .strict();

const MAX_CODE_COLLISION_RETRIES = 8;
const sharedInFlightEmailUserIds = new Set<string>();

function sanitizeEmailError(error: unknown): string {
  if (error instanceof HttpError) return error.message.slice(0, 255);
  return "Failed to deliver email";
}

function acquireEmailLocks(lockSet: Set<string>, userIds: string[]): void {
  for (const id of userIds) {
    if (lockSet.has(id)) {
      throw new HttpError(
        409,
        "A voting code email or resend request is already in progress for one or more selected students. Please wait.",
      );
    }
  }
  for (const id of userIds) {
    lockSet.add(id);
  }
}

function releaseEmailLocks(lockSet: Set<string>, userIds: string[]): void {
  for (const id of userIds) {
    lockSet.delete(id);
  }
}

async function persistEmailStatus(input: {
  eventId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  codeHash: string;
  status: "SENT" | "FAILED";
  error?: string | null;
  at: Date;
}): Promise<void> {
  const update =
    input.status === "SENT"
      ? {
          emailStatus: "SENT" as const,
          emailSentAt: input.at,
          emailAttemptedAt: input.at,
          emailLastError: null,
        }
      : {
          emailStatus: "FAILED" as const,
          emailAttemptedAt: input.at,
          emailLastError: (input.error ?? "Failed to deliver email").slice(0, 255),
        };
  await VotingCodeModel.updateOne(
    { eventId: input.eventId, userId: input.userId, codeHash: input.codeHash },
    { $set: update },
  );
}

async function createUniqueCodeForStudent(input: {
  eventId: mongoose.Types.ObjectId;
  expiresAt: Date | null;
  userId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  now: Date;
  overwriteExisting: boolean;
  previousCodeHash?: string | null;
  attemptedAt?: Date | null;
}): Promise<{
  created: boolean;
  formattedCode?: string;
  codeHash?: string;
  codeHint?: string;
  generationVersion?: number;
  generatedAt?: Date;
}> {
  for (let attempt = 0; attempt < MAX_CODE_COLLISION_RETRIES; attempt += 1) {
    const generated = generatePlainVotingCode();
    const codeHash = hashVotingCode(generated.raw);
    if (input.previousCodeHash && verifyVotingCodeHash(codeHash, input.previousCodeHash)) {
      continue;
    }
    try {
      if (input.overwriteExisting) {
        const doc = await VotingCodeModel.findOneAndUpdate(
          { eventId: input.eventId, userId: input.userId },
          {
            $set: {
              eventId: input.eventId,
              expiresAt: input.expiresAt,
              codeHash,
              codeHint: generated.hint,
              status: "ACTIVE",
              emailStatus: "PENDING",
              emailLastError: null,
              emailSentAt: null,
              emailAttemptedAt: input.attemptedAt ?? null,
              generatedBy: input.actorId,
              generatedAt: input.now,
            },
            $inc: { generationVersion: 1 },
          },
          { upsert: true, new: true, setDefaultsOnInsert: false },
        ).lean<IVotingCode>();
        return {
          created: true,
          formattedCode: generated.formatted,
          codeHash,
          codeHint: generated.hint,
          generationVersion: doc.generationVersion,
          generatedAt: input.now,
        };
      }
      const doc = await VotingCodeModel.create({
        eventId: input.eventId,
        expiresAt: input.expiresAt,
        userId: input.userId,
        codeHash,
        codeHint: generated.hint,
        generationVersion: 1,
        status: "ACTIVE",
        emailStatus: "PENDING",
        emailLastError: null,
        emailSentAt: null,
        emailAttemptedAt: input.attemptedAt ?? null,
        generatedBy: input.actorId,
        generatedAt: input.now,
      });
      return {
        created: true,
        formattedCode: generated.formatted,
        codeHash,
        codeHint: generated.hint,
        generationVersion: doc.generationVersion,
        generatedAt: input.now,
      };
    } catch (error) {
      if (!isMongoDuplicateError(error)) throw error;
      const dupField = extractDuplicateKeyField(error);
      if (dupField?.includes("userId") && !input.overwriteExisting) {
        // Another concurrent request already generated a code for this student in this event.
        return { created: false };
      }
      // Otherwise retry with a newly generated random code on hash collision.
    }
  }
  throw new HttpError(500, "Could not generate a unique voting code. Please retry.");
}

export const listVotingCodes: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const now = new Date();
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
  const assigned = typeof req.query.assigned === "string" ? req.query.assigned.toUpperCase() : "ALL";
  const emailStatusFilter =
    typeof req.query.emailStatus === "string" ? req.query.emailStatus.toUpperCase() : "ALL";
  const requestedEventId =
    typeof req.query.eventId === "string" ? req.query.eventId.trim() : "";

  let selectedEvent: IVotingEvent | null;
  if (requestedEventId) {
    if (!mongoose.isValidObjectId(requestedEventId)) {
      throw new HttpError(400, "Invalid event ID");
    }
    selectedEvent = await VotingEventModel.findById(requestedEventId).lean<IVotingEvent | null>();
    if (!selectedEvent) {
      throw new HttpError(404, "Voting event not found");
    }
    if (
      (selectedEvent.status === "DRAFT" || selectedEvent.status === "ACTIVE") &&
      selectedEvent.endDate &&
      new Date(selectedEvent.endDate).getTime() <= now.getTime()
    ) {
      await completeEventAndPurgeCodes(selectedEvent._id, {
        now,
        reason: "Automatically ended when End Date & Time passed",
      });
      selectedEvent = { ...selectedEvent, status: "COMPLETED" };
    }
  } else {
    selectedEvent =
      (await VotingEventModel.findOne({ status: "ACTIVE" }).sort({ createdAt: -1 }).lean<IVotingEvent | null>()) ??
      (await VotingEventModel.findOne({ status: "DRAFT" }).sort({ createdAt: -1 }).lean<IVotingEvent | null>()) ??
      null;
    if (
      selectedEvent &&
      selectedEvent.endDate &&
      new Date(selectedEvent.endDate).getTime() <= now.getTime()
    ) {
      await completeEventAndPurgeCodes(selectedEvent._id, {
        now,
        reason: "Automatically ended when End Date & Time passed",
      });
      selectedEvent = null;
    }
  }

  const eventOid = selectedEvent?._id ?? null;
  const [students, majors, codes, usageAgg] = await Promise.all([
    UserModel.find({ role: "STUDENT" }).select("-passwordHash").sort({ rollNumber: 1, createdAt: 1 }).lean<IUser[]>(),
    MajorModel.find().lean<IMajor[]>(),
    eventOid
      ? VotingCodeModel.find({ eventId: eventOid }).select("-codeHash").lean<IVotingCode[]>()
      : Promise.resolve([] as IVotingCode[]),
    eventOid
      ? VotingCodeUsageModel.aggregate<{ _id: mongoose.Types.ObjectId; eventsUsed: number }>([
          { $match: { eventId: eventOid } },
          { $group: { _id: { userId: "$userId", eventId: "$eventId", roundNumber: "$roundNumber" } } },
          { $group: { _id: "$_id.userId", eventsUsed: { $sum: 1 } } },
        ])
      : Promise.resolve([] as Array<{ _id: mongoose.Types.ObjectId; eventsUsed: number }>),
  ]);

  const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
  const codeMap = new Map(codes.map((c) => [c.userId.toString(), c]));
  const usageMap = new Map(usageAgg.map((u) => [u._id.toString(), u.eventsUsed]));

  const allRows = students.map((student) => {
    const id = student._id.toString();
    const major = student.majorId ? majorMap.get(student.majorId.toString()) : undefined;
    const code = codeMap.get(id);
    const hasCode = Boolean(code && code.status === "ACTIVE");
    const emailStatus = hasCode ? (code?.emailStatus ?? "PENDING") : null;
    return {
      userId: id,
      name: student.name,
      email: student.email,
      rollNumber: student.rollNumber,
      majorCode: major?.code ?? "—",
      majorName: major?.name ?? "Unassigned",
      accountStatus: student.status,
      hasCode,
      codeHint: code?.codeHint ?? null,
      codeStatus: code?.status ?? null,
      emailStatus,
      emailLastError: code?.emailLastError ?? null,
      emailSentAt: code?.emailSentAt ? code.emailSentAt.toISOString() : null,
      emailAttemptedAt: code?.emailAttemptedAt ? code.emailAttemptedAt.toISOString() : null,
      generationVersion: code?.generationVersion ?? 0,
      generatedAt: code?.generatedAt ? code.generatedAt.toISOString() : null,
      usedEventsCount: usageMap.get(id) ?? 0,
    };
  });

  const usedCount = allRows.filter((r) => r.usedEventsCount > 0).length;
  const withCodesCount = allRows.filter((r) => r.hasCode).length;
  const stats = {
    totalStudents: allRows.length,
    activeStudents: allRows.filter((r) => r.accountStatus === "ACTIVE").length,
    withCodes: withCodesCount,
    withoutCodes: allRows.filter((r) => r.accountStatus !== "SUSPENDED" && !r.hasCode).length,
    usedInAnyEvent: usedCount,
    remainingCodes:
      selectedEvent && selectedEvent.status !== "COMPLETED" && selectedEvent.status !== "ARCHIVED"
        ? Math.max(0, withCodesCount - usedCount)
        : 0,
    emailsSent: allRows.filter(
      (r) => r.accountStatus === "ACTIVE" && r.hasCode && Boolean(r.email?.trim()) && r.emailStatus === "SENT",
    ).length,
    emailsFailed: allRows.filter(
      (r) => r.accountStatus === "ACTIVE" && r.hasCode && Boolean(r.email?.trim()) && r.emailStatus === "FAILED",
    ).length,
  };

  const rows = allRows.filter((r) => {
    if (assigned === "ASSIGNED" && !r.hasCode) return false;
    if (assigned === "MISSING" && r.hasCode) return false;
    if (emailStatusFilter !== "ALL" && r.emailStatus !== emailStatusFilter) return false;
    if (search) {
      const haystacks = [r.name, r.email ?? "", r.rollNumber ?? "", r.majorCode];
      if (!haystacks.some((h) => h.toLowerCase().includes(search))) return false;
    }
    return true;
  });

  res.json({
    success: true,
    event: selectedEvent
      ? {
          id: selectedEvent._id.toString(),
          name: selectedEvent.name,
          status: selectedEvent.status,
          startDate: selectedEvent.startDate ? new Date(selectedEvent.startDate).toISOString() : null,
          endDate: selectedEvent.endDate ? new Date(selectedEvent.endDate).toISOString() : null,
          canGenerateOtp: isEventEligibleForOtp(selectedEvent, now),
        }
      : null,
    votingCodes: rows,
    stats,
  });
};

export const generateVotingCodes: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const parsed = generateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid code generation request");
  }
  const { mode, eventId } = parsed.data;
  const now = new Date();
  const activeEvent = await assertEventActiveForOtp(eventId, now);
  const eventOid = activeEvent._id;
  const expiresAt = activeEvent.endDate ? new Date(activeEvent.endDate) : null;
  const actorId = new mongoose.Types.ObjectId(req.mongoUser!.id);

  const [students, majors, existingCodes] = await Promise.all([
    UserModel.find({ role: "STUDENT" }).select("-passwordHash").sort({ rollNumber: 1, createdAt: 1 }).lean<IUser[]>(),
    MajorModel.find().lean<IMajor[]>(),
    VotingCodeModel.find(
      { eventId: eventOid, status: "ACTIVE" },
      { userId: 1, codeHash: 1, emailStatus: 1 },
    ).lean<
      Array<{ userId: mongoose.Types.ObjectId; codeHash?: string; emailStatus?: string }>
    >(),
  ]);

  const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
  const existingUserIds = new Set(existingCodes.map((c) => c.userId.toString()));
  const existingHashMap = new Map(
    existingCodes.map((c) => [c.userId.toString(), c.codeHash ?? null]),
  );
  const existingEmailStatusMap = new Map(
    existingCodes.map((c) => [c.userId.toString(), c.emailStatus ?? "PENDING"]),
  );

  let skippedAlreadyAssigned = 0;
  let suspendedSkipped = 0;
  const targetStudents: IUser[] = [];
  for (const student of students) {
    if (student.status === "SUSPENDED") {
      suspendedSkipped += 1;
      continue;
    }
    const studentId = student._id.toString();
    const hasActiveCode = existingUserIds.has(studentId);
    const emailStatus = existingEmailStatusMap.get(studentId) ?? "PENDING";
    if (mode === "missing" && hasActiveCode) {
      skippedAlreadyAssigned += 1;
      continue;
    }
    if (mode === "regenerate_failed" && (!hasActiveCode || emailStatus !== "FAILED")) {
      skippedAlreadyAssigned += 1;
      continue;
    }
    if (mode === "regenerate_pending" && (!hasActiveCode || emailStatus !== "PENDING")) {
      skippedAlreadyAssigned += 1;
      continue;
    }
    targetStudents.push(student);
  }

  const lockKeys = targetStudents.map((s) => `${eventOid.toString()}:${s._id.toString()}`);
  acquireEmailLocks(sharedInFlightEmailUserIds, lockKeys);

  const generatedCodes: Array<{
    userId: string;
    eventId: string;
    name: string;
    rollNumber: string | null;
    email: string | null;
    majorCode: string;
    code: string;
    codeHint: string;
    generationVersion: number;
    generatedAt: string;
    emailStatus: "PENDING";
    emailLastError: null;
    emailSentAt: null;
    emailAttemptedAt: null;
  }> = [];

  try {
    for (const student of targetStudents) {
      const studentId = student._id.toString();
      const result = await createUniqueCodeForStudent({
        eventId: eventOid,
        expiresAt,
        userId: student._id,
        actorId,
        now,
        overwriteExisting: mode !== "missing",
        previousCodeHash: existingHashMap.get(studentId) ?? null,
      });
      if (!result.created || !result.formattedCode || !result.codeHint) {
        skippedAlreadyAssigned += 1;
        continue;
      }
      const major = student.majorId ? majorMap.get(student.majorId.toString()) : undefined;
      generatedCodes.push({
        userId: studentId,
        eventId: eventOid.toString(),
        name: student.name,
        rollNumber: student.rollNumber,
        email: student.email,
        majorCode: major?.code ?? "—",
        code: result.formattedCode,
        codeHint: result.codeHint,
        generationVersion: result.generationVersion ?? 1,
        generatedAt: (result.generatedAt ?? now).toISOString(),
        emailStatus: "PENDING",
        emailLastError: null,
        emailSentAt: null,
        emailAttemptedAt: null,
      });
    }
  } finally {
    releaseEmailLocks(sharedInFlightEmailUserIds, lockKeys);
  }

  const actionTitle =
    mode === "regenerate_all"
      ? `Regenerated ${generatedCodes.length} voting code${generatedCodes.length === 1 ? "" : "s"}`
      : mode === "regenerate_failed"
        ? `Regenerated ${generatedCodes.length} failed voting code${generatedCodes.length === 1 ? "" : "s"}`
        : mode === "regenerate_pending"
          ? `Regenerated ${generatedCodes.length} pending voting code${generatedCodes.length === 1 ? "" : "s"}`
          : `Generated ${generatedCodes.length} voting code${generatedCodes.length === 1 ? "" : "s"}`;

  await ActivityLogModel.create({
    kind: "VOTING_CODES_GENERATED",
    title: actionTitle,
    subtitle: `${activeEvent.name} · Authorized by ${req.mongoUser!.name} · ${skippedAlreadyAssigned} kept unchanged`,
    sessionId: null,
    at: now,
  });

  res.status(generatedCodes.length > 0 ? 201 : 200).json({
    success: true,
    eventId: eventOid.toString(),
    mode,
    generatedCount: generatedCodes.length,
    skippedAlreadyAssigned,
    suspendedSkipped,
    generatedCodes,
  });
};

export const VOTING_CODE_EMAIL_BATCH_SIZE = 10;

const sendVotingCodeEmailsSchema = z
  .object({
    eventId: z.string().trim().min(1, "Select a voting event"),
    recipients: z
      .array(
        z
          .object({
            userId: z.string().trim().min(1),
            email: z.string().trim().email("Invalid recipient email address").max(255),
            name: z.string().trim().min(1).max(255),
            rollNumber: z.string().trim().max(100).nullable().optional(),
            majorCode: z.string().trim().max(50).nullable().optional(),
            code: z.string().trim().min(1).max(32),
          })
          .strict(),
      )
      .min(1, "Provide at least one recipient")
      .max(
        VOTING_CODE_EMAIL_BATCH_SIZE,
        `Send at most ${VOTING_CODE_EMAIL_BATCH_SIZE} voting code emails per batch`,
      ),
    batchNumber: z.number().int().min(1).max(10_000).optional(),
    totalBatches: z.number().int().min(1).max(10_000).optional(),
  })
  .strict();

const resendVotingCodesSchema = z
  .object({
    eventId: z.string().trim().min(1, "Select a voting event"),
    userIds: z
      .array(z.string().trim().min(1))
      .min(1, "Select at least one student to resend")
      .max(
        VOTING_CODE_EMAIL_BATCH_SIZE,
        `Resend at most ${VOTING_CODE_EMAIL_BATCH_SIZE} voting codes per batch`,
      ),
    reason: z
      .enum(["resend_sent", "retry_failed", "individual"])
      .default("individual"),
    batchNumber: z.number().int().min(1).max(10_000).optional(),
    totalBatches: z.number().int().min(1).max(10_000).optional(),
  })
  .strict();

export interface VotingCodeEmailHandlerOptions {
  mailer?: OtpMailer;
  inFlightUserIds?: Set<string>;
}

export function createSendVotingCodeEmailsHandler(
  options: VotingCodeEmailHandlerOptions = {},
): RequestHandler {
  const mailer = options.mailer ?? createSmtpMailer();
  const inFlightUserIds = options.inFlightUserIds ?? sharedInFlightEmailUserIds;

  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const parsed = sendVotingCodeEmailsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid voting code email batch");
    }
    if (!mailer.isConfigured() || !mailer.sendVotingCode) {
      throw new HttpError(
        503,
        "SMTP email delivery is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in server/.env.",
      );
    }

    const { eventId, recipients, batchNumber, totalBatches } = parsed.data;
    const activeEvent = await assertEventActiveForOtp(eventId);
    const eventOid = activeEvent._id;
    const seenUserIds = new Set<string>();
    const validObjectIds: mongoose.Types.ObjectId[] = [];
    for (const recipient of recipients) {
      if (seenUserIds.has(recipient.userId)) {
        throw new HttpError(400, "Duplicate student user ID in email batch");
      }
      seenUserIds.add(recipient.userId);
      if (mongoose.isValidObjectId(recipient.userId)) {
        validObjectIds.push(new mongoose.Types.ObjectId(recipient.userId));
      }
    }

    const lockKeys = [...seenUserIds].map((id) => `${eventOid.toString()}:${id}`);
    acquireEmailLocks(inFlightUserIds, lockKeys);

    try {
      const [users, codes, majors] =
        validObjectIds.length > 0
          ? await Promise.all([
              UserModel.find({ _id: { $in: validObjectIds } })
                .select("-passwordHash")
                .lean<IUser[]>(),
              VotingCodeModel.find({
                eventId: eventOid,
                userId: { $in: validObjectIds },
                status: "ACTIVE",
              }).lean<IVotingCode[]>(),
              MajorModel.find().lean<IMajor[]>(),
            ])
          : [[], [], []];

      const userMap = new Map(users.map((u) => [u._id.toString(), u]));
      const codeMap = new Map(codes.map((c) => [c.userId.toString(), c]));
      const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));

      const results: Array<{
        userId: string;
        email: string;
        status: "sent" | "failed";
        error?: string;
      }> = [];
      let sentCount = 0;
      let failedCount = 0;

      for (const recipient of recipients) {
        const normalizedEmail = normalizeEmail(recipient.email);
        const user = userMap.get(recipient.userId);
        if (!user || user.role !== "STUDENT") {
          failedCount += 1;
          results.push({ userId: recipient.userId, email: normalizedEmail, status: "failed", error: "Student account not found" });
          continue;
        }
        if (user.status !== "ACTIVE") {
          failedCount += 1;
          results.push({ userId: recipient.userId, email: normalizedEmail, status: "failed", error: "Student account is not active" });
          continue;
        }
        if (!user.email || normalizeEmail(user.email) !== normalizedEmail) {
          failedCount += 1;
          results.push({ userId: recipient.userId, email: normalizedEmail, status: "failed", error: "Email does not match student account" });
          continue;
        }
        if (!isValidVotingCodeFormat(recipient.code)) {
          failedCount += 1;
          results.push({ userId: recipient.userId, email: normalizedEmail, status: "failed", error: "Invalid voting code format" });
          continue;
        }
        const activeCode = codeMap.get(recipient.userId);
        const candidateHash = hashVotingCode(recipient.code);
        if (!activeCode || !verifyVotingCodeHash(candidateHash, activeCode.codeHash)) {
          failedCount += 1;
          results.push({
            userId: recipient.userId,
            email: normalizedEmail,
            status: "failed",
            error: "Code does not match student's active voting code",
          });
          continue;
        }

        const major = user.majorId ? majorMap.get(user.majorId.toString()) : undefined;
        try {
          await mailer.sendVotingCode({
            to: user.email,
            name: user.name,
            rollNumber: user.rollNumber,
            majorCode: major?.code ?? recipient.majorCode ?? null,
            code: formatVotingCode(normalizeVotingCode(recipient.code)),
          });
          await persistEmailStatus({
            eventId: eventOid,
            userId: user._id,
            codeHash: activeCode.codeHash,
            status: "SENT",
            at: new Date(),
          });
          sentCount += 1;
          results.push({ userId: recipient.userId, email: user.email, status: "sent" });
        } catch (error) {
          const errorMessage = sanitizeEmailError(error);
          await persistEmailStatus({
            eventId: eventOid,
            userId: user._id,
            codeHash: activeCode.codeHash,
            status: "FAILED",
            error: errorMessage,
            at: new Date(),
          });
          failedCount += 1;
          results.push({
            userId: recipient.userId,
            email: user.email,
            status: "failed",
            error: errorMessage,
          });
        }
      }

      if (sentCount > 0) {
        const batchLabel =
          batchNumber && totalBatches ? ` (batch ${batchNumber}/${totalBatches})` : "";
        await ActivityLogModel.create({
          kind: "VOTING_CODES_EMAILED",
          title: `Emailed ${sentCount} voting code${sentCount === 1 ? "" : "s"}${batchLabel}`,
          subtitle: `Authorized by ${req.mongoUser!.name}${failedCount > 0 ? ` · ${failedCount} failed` : ""}`,
          sessionId: null,
          at: new Date(),
        });
      }

      res.status(200).json({
        success: true,
        total: recipients.length,
        sentCount,
        failedCount,
        results,
      });
    } finally {
      releaseEmailLocks(inFlightUserIds, lockKeys);
    }
  };
}

export function createResendVotingCodesHandler(
  options: VotingCodeEmailHandlerOptions = {},
): RequestHandler {
  const mailer = options.mailer ?? createSmtpMailer();
  const inFlightUserIds = options.inFlightUserIds ?? sharedInFlightEmailUserIds;

  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const parsed = resendVotingCodesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid resend request");
    }
    if (!mailer.isConfigured() || !mailer.sendVotingCode) {
      throw new HttpError(
        503,
        "SMTP email delivery is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in server/.env.",
      );
    }

    const { eventId, userIds, reason, batchNumber, totalBatches } = parsed.data;
    const activeEvent = await assertEventActiveForOtp(eventId);
    const eventOid = activeEvent._id;
    const expiresAt = activeEvent.endDate ? new Date(activeEvent.endDate) : null;
    const seenUserIds = new Set<string>();
    const validObjectIds: mongoose.Types.ObjectId[] = [];
    for (const userId of userIds) {
      if (seenUserIds.has(userId)) {
        throw new HttpError(400, "Duplicate student user ID in resend batch");
      }
      seenUserIds.add(userId);
      if (mongoose.isValidObjectId(userId)) {
        validObjectIds.push(new mongoose.Types.ObjectId(userId));
      }
    }

    const lockKeys = [...seenUserIds].map((id) => `${eventOid.toString()}:${id}`);
    acquireEmailLocks(inFlightUserIds, lockKeys);

    try {
      const [users, existingCodes, majors] =
        validObjectIds.length > 0
          ? await Promise.all([
              UserModel.find({ _id: { $in: validObjectIds } })
                .select("-passwordHash")
                .lean<IUser[]>(),
              VotingCodeModel.find({
                eventId: eventOid,
                userId: { $in: validObjectIds },
              }).lean<IVotingCode[]>(),
              MajorModel.find().lean<IMajor[]>(),
            ])
          : [[], [], []];

      const userMap = new Map(users.map((u) => [u._id.toString(), u]));
      const codeMap = new Map(existingCodes.map((c) => [c.userId.toString(), c]));
      const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
      const actorId = new mongoose.Types.ObjectId(req.mongoUser!.id);

      const results: Array<{
        userId: string;
        email: string | null;
        status: "sent" | "failed";
        regenerated: boolean;
        error?: string;
      }> = [];
      const generatedCodes: Array<{
        userId: string;
        name: string;
        rollNumber: string | null;
        email: string | null;
        majorCode: string;
        code: string;
        codeHint: string;
        generationVersion: number;
        generatedAt: string;
        emailStatus: "SENT" | "FAILED";
        emailLastError: string | null;
        emailSentAt: string | null;
        emailAttemptedAt: string;
      }> = [];

      let regeneratedCount = 0;
      let sentCount = 0;
      let failedCount = 0;

      for (const userId of userIds) {
        const user = userMap.get(userId);
        if (!user || user.role !== "STUDENT") {
          failedCount += 1;
          results.push({
            userId,
            email: null,
            status: "failed",
            regenerated: false,
            error: "Student account not found",
          });
          continue;
        }
        if (user.status !== "ACTIVE") {
          failedCount += 1;
          results.push({
            userId,
            email: user.email ? normalizeEmail(user.email) : null,
            status: "failed",
            regenerated: false,
            error: "Student account is not active",
          });
          continue;
        }
        const trimmedEmail = user.email?.trim() ?? "";
        if (!trimmedEmail) {
          failedCount += 1;
          results.push({
            userId,
            email: null,
            status: "failed",
            regenerated: false,
            error: "Student has no email address on file",
          });
          continue;
        }

        const now = new Date();
        const existingCode = codeMap.get(userId);
        const generated = await createUniqueCodeForStudent({
          eventId: eventOid,
          expiresAt,
          userId: user._id,
          actorId,
          now,
          overwriteExisting: true,
          previousCodeHash: existingCode?.codeHash ?? null,
          attemptedAt: now,
        });
        regeneratedCount += 1;

        const major = user.majorId ? majorMap.get(user.majorId.toString()) : undefined;
        const majorCode = major?.code ?? "—";
        const newHash = generated.codeHash!;
        const formattedCode = generated.formattedCode!;

        try {
          await mailer.sendVotingCode({
            to: trimmedEmail,
            name: user.name,
            rollNumber: user.rollNumber,
            majorCode,
            code: formattedCode,
          });
          const sentAt = new Date();
          await persistEmailStatus({
            eventId: eventOid,
            userId: user._id,
            codeHash: newHash,
            status: "SENT",
            at: sentAt,
          });
          sentCount += 1;
          results.push({
            userId,
            email: trimmedEmail,
            status: "sent",
            regenerated: true,
          });
          generatedCodes.push({
            userId,
            name: user.name,
            rollNumber: user.rollNumber,
            email: trimmedEmail,
            majorCode,
            code: formattedCode,
            codeHint: generated.codeHint!,
            generationVersion: generated.generationVersion ?? 1,
            generatedAt: (generated.generatedAt ?? now).toISOString(),
            emailStatus: "SENT",
            emailLastError: null,
            emailSentAt: sentAt.toISOString(),
            emailAttemptedAt: sentAt.toISOString(),
          });
        } catch (error) {
          const failedAt = new Date();
          const errorMessage = sanitizeEmailError(error);
          // Keep the newly generated code hash in MongoDB; never restore the invalidated code.
          await persistEmailStatus({
            eventId: eventOid,
            userId: user._id,
            codeHash: newHash,
            status: "FAILED",
            error: errorMessage,
            at: failedAt,
          });
          failedCount += 1;
          results.push({
            userId,
            email: trimmedEmail,
            status: "failed",
            regenerated: true,
            error: errorMessage,
          });
          generatedCodes.push({
            userId,
            name: user.name,
            rollNumber: user.rollNumber,
            email: trimmedEmail,
            majorCode,
            code: formattedCode,
            codeHint: generated.codeHint!,
            generationVersion: generated.generationVersion ?? 1,
            generatedAt: (generated.generatedAt ?? now).toISOString(),
            emailStatus: "FAILED",
            emailLastError: errorMessage,
            emailSentAt: null,
            emailAttemptedAt: failedAt.toISOString(),
          });
        }
      }

      if (regeneratedCount > 0) {
        const batchLabel =
          batchNumber && totalBatches ? ` (batch ${batchNumber}/${totalBatches})` : "";
        const actionLabel =
          reason === "resend_sent"
            ? "Resent sent"
            : reason === "retry_failed"
              ? "Retried failed"
              : "Resent";
        await ActivityLogModel.create({
          kind: "VOTING_CODES_RESENT",
          title: `${actionLabel} ${regeneratedCount} regenerated voting code${regeneratedCount === 1 ? "" : "s"}${batchLabel}`,
          subtitle: `Authorized by ${req.mongoUser!.name} · ${sentCount} sent${failedCount > 0 ? ` · ${failedCount} failed` : ""}`,
          sessionId: null,
          at: new Date(),
        });
      }

      res.status(200).json({
        success: true,
        total: userIds.length,
        regeneratedCount,
        sentCount,
        failedCount,
        results,
        generatedCodes,
      });
    } finally {
      releaseEmailLocks(inFlightUserIds, lockKeys);
    }
  };
}

export const sendVotingCodeEmails: RequestHandler = createSendVotingCodeEmailsHandler();
export const resendVotingCodes: RequestHandler = createResendVotingCodesHandler();

export const regenerateSingleVotingCode: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (typeof req.params.userId !== "string" || !mongoose.isValidObjectId(req.params.userId)) {
    throw new HttpError(400, "Invalid student user ID");
  }
  const eventId =
    typeof req.body?.eventId === "string" ? req.body.eventId.trim() : "";
  const now = new Date();
  const activeEvent = await assertEventActiveForOtp(eventId, now);
  const eventOid = activeEvent._id;
  const expiresAt = activeEvent.endDate ? new Date(activeEvent.endDate) : null;

  const student = await UserModel.findById(req.params.userId).select("-passwordHash").lean<IUser | null>();
  if (!student) throw new HttpError(404, "Student account not found");
  if (student.role !== "STUDENT") {
    throw new HttpError(400, "Voting codes can only be generated for registered student accounts");
  }
  if (student.status === "SUSPENDED") {
    throw new HttpError(409, "Cannot generate a voting code for a suspended student account");
  }

  const studentId = student._id.toString();
  const lockKey = `${eventOid.toString()}:${studentId}`;
  acquireEmailLocks(sharedInFlightEmailUserIds, [lockKey]);
  try {
    const existingCode = await VotingCodeModel.findOne(
      { eventId: eventOid, userId: student._id },
      { codeHash: 1 },
    ).lean<{ codeHash?: string } | null>();
    const actorId = new mongoose.Types.ObjectId(req.mongoUser!.id);
    const result = await createUniqueCodeForStudent({
      eventId: eventOid,
      expiresAt,
      userId: student._id,
      actorId,
      now,
      overwriteExisting: true,
      previousCodeHash: existingCode?.codeHash ?? null,
    });
    const major = student.majorId ? await MajorModel.findById(student.majorId).lean<IMajor | null>() : null;

    await ActivityLogModel.create({
      kind: "VOTING_CODE_REGENERATED",
      title: `Regenerated voting code`,
      subtitle: `${activeEvent.name} · ${student.name}${student.rollNumber ? ` (${student.rollNumber})` : ""} · Authorized by ${req.mongoUser!.name}`,
      sessionId: null,
      at: now,
    });

    res.status(200).json({
      success: true,
      generatedCode: {
        userId: studentId,
        eventId: eventOid.toString(),
        name: student.name,
        rollNumber: student.rollNumber,
        email: student.email,
        majorCode: major?.code ?? "—",
        code: result.formattedCode!,
        codeHint: result.codeHint!,
        generationVersion: result.generationVersion ?? 1,
        generatedAt: (result.generatedAt ?? now).toISOString(),
        emailStatus: "PENDING",
        emailLastError: null,
        emailSentAt: null,
        emailAttemptedAt: null,
      },
    });
  } finally {
    releaseEmailLocks(sharedInFlightEmailUserIds, [lockKey]);
  }
};
