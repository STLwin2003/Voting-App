import mongoose from "mongoose";
import {
  ActivityLogModel,
  ElectionControlModel,
  VotingCodeModel,
  VotingEventModel,
  VotingSessionModel,
  type IVotingEvent,
} from "../models/index.js";
import { emitElectionUpdated } from "../realtime/socket.js";
import { HttpError } from "../utils/http-error.js";

export function isEventWithinWindow(
  event: Pick<IVotingEvent, "status" | "startDate" | "endDate">,
  now: Date = new Date(),
): boolean {
  if (event.status !== "ACTIVE") return false;
  const nowMs = now.getTime();
  if (event.startDate && new Date(event.startDate).getTime() > nowMs) return false;
  if (event.endDate && new Date(event.endDate).getTime() <= nowMs) return false;
  return true;
}

/**
 * Checks whether an event allows OTP code generation, regeneration, or emailing.
 * Both Upcoming (DRAFT) and Active (ACTIVE) events are eligible as long as endDate has not passed.
 * Voting submission still strictly requires isEventWithinWindow().
 */
export function isEventEligibleForOtp(
  event: Pick<IVotingEvent, "status" | "endDate">,
  now: Date = new Date(),
): boolean {
  if (event.status !== "DRAFT" && event.status !== "ACTIVE") return false;
  if (event.endDate && new Date(event.endDate).getTime() <= now.getTime()) return false;
  return true;
}

/**
 * Deletes only OTP voting code records for the given event.
 * Preserves students, candidates, event metadata, ballots, participation, usage logs, and voting history.
 */
export async function deleteEventVotingCodes(
  eventId: mongoose.Types.ObjectId,
): Promise<number> {
  const result = await VotingCodeModel.deleteMany({ eventId });
  return Number(result?.deletedCount ?? 0);
}

/**
 * Idempotently ends an event, closes any active/paused child sessions, releases the control lock,
 * and deletes all OTP voting codes belonging exclusively to that event.
 */
export async function completeEventAndPurgeCodes(
  eventId: mongoose.Types.ObjectId,
  options: { now?: Date; reason?: string; logIfEmpty?: boolean } = {},
): Promise<{ transitioned: boolean; deletedCodes: number; eventName: string | null }> {
  const now = options.now ?? new Date();
  const reason = options.reason ?? "Automatically ended when event End Date & Time passed";

  const updated = await VotingEventModel.findOneAndUpdate(
    { _id: eventId, status: { $in: ["DRAFT", "ACTIVE"] } },
    { $set: { status: "COMPLETED" } },
    { new: true },
  ).lean<IVotingEvent | null>();

  const transitioned = Boolean(updated);

  if (transitioned) {
    await VotingSessionModel.updateMany(
      { eventId, status: { $in: ["RUNNING", "PAUSED"] } },
      {
        $set: {
          status: "COMPLETED",
          completedAt: now,
          deadlineAt: null,
          remainingMs: null,
        },
      },
    );
    await ElectionControlModel.updateOne(
      { _id: "singleton", activeEventId: eventId },
      { $set: { activeMode: null, activeEventId: null, activeSessionId: null, lockedAt: null } },
    );
  }

  // Always run deleteMany so cleanup is idempotent even after a crash between status update and deletion.
  const deletedCodes = await deleteEventVotingCodes(eventId);

  if (transitioned || deletedCodes > 0 || options.logIfEmpty) {
    const label = updated?.name ?? eventId.toString();
    await ActivityLogModel.create({
      kind: "EVENT_COMPLETED",
      title: `Event ended: ${label}`,
      subtitle: `${reason} · ${deletedCodes} OTP code${deletedCodes === 1 ? "" : "s"} deleted`,
      sessionId: null,
      at: now,
    });
    emitElectionUpdated("event_completed", {
      eventId: eventId.toString(),
    });
  }

  return { transitioned, deletedCodes, eventName: updated?.name ?? null };
}

/**
 * Periodic and startup sweep:
 * 1. Transitions any DRAFT/ACTIVE event whose endDate <= now to COMPLETED and deletes its OTP codes.
 * 2. Purges any orphaned OTP codes still attached to COMPLETED/ARCHIVED events (crash-recovery safety net).
 * Never touches OTP codes belonging to other active events.
 */
export async function sweepExpiredEvents(
  now: Date = new Date(),
): Promise<{ expiredEventsCount: number; deletedCodesCount: number }> {
  let expiredEventsCount = 0;
  let deletedCodesCount = 0;

  const expiredEvents = await VotingEventModel.find(
    {
      status: { $in: ["DRAFT", "ACTIVE"] },
      endDate: { $ne: null, $lte: now },
    },
    { _id: 1, name: 1 },
  ).lean<Array<{ _id: mongoose.Types.ObjectId; name: string }>>();

  for (const ev of expiredEvents) {
    const outcome = await completeEventAndPurgeCodes(ev._id, {
      now,
      reason: "Automatically ended when End Date & Time passed",
    });
    if (outcome.transitioned) expiredEventsCount += 1;
    deletedCodesCount += outcome.deletedCodes;
  }

  // Crash-recovery: delete any leftover OTP codes still tied to COMPLETED or ARCHIVED events.
  const eventIdsWithCodes = await VotingCodeModel.distinct("eventId");
  if (Array.isArray(eventIdsWithCodes) && eventIdsWithCodes.length > 0) {
    const validIds = eventIdsWithCodes.filter((id): id is mongoose.Types.ObjectId =>
      Boolean(id) && mongoose.isValidObjectId(id),
    );
    if (validIds.length > 0) {
      const closedEvents = await VotingEventModel.find(
        { _id: { $in: validIds }, status: { $in: ["COMPLETED", "ARCHIVED"] } },
        { _id: 1 },
      ).lean<Array<{ _id: mongoose.Types.ObjectId }>>();
      for (const closed of closedEvents) {
        deletedCodesCount += await deleteEventVotingCodes(closed._id);
      }
    }
  }

  return { expiredEventsCount, deletedCodesCount };
}

/**
 * Validates that the specified event exists, is not COMPLETED/ARCHIVED, and has not passed endDate.
 * Allows OTP generation/emailing for both created (DRAFT / Upcoming) and ACTIVE events.
 * If the event has passed endDate, completes it and purges its OTP codes immediately before rejecting.
 */
export async function assertEventActiveForOtp(
  rawEventId: unknown,
  now: Date = new Date(),
): Promise<IVotingEvent> {
  if (typeof rawEventId !== "string" || !mongoose.isValidObjectId(rawEventId)) {
    throw new HttpError(400, "Select a valid voting event");
  }
  const eventOid = new mongoose.Types.ObjectId(rawEventId);
  const event = await VotingEventModel.findById(eventOid).lean<IVotingEvent | null>();
  if (!event) {
    throw new HttpError(404, "Voting event not found. Create an event before managing OTP codes.");
  }

  if (event.endDate && new Date(event.endDate).getTime() <= now.getTime()) {
    await completeEventAndPurgeCodes(event._id, {
      now,
      reason: "Automatically ended when End Date & Time passed",
    });
    throw new HttpError(
      409,
      `Event "${event.name}" has ended. Its voting OTP codes have been invalidated and deleted.`,
    );
  }

  if (event.status === "COMPLETED" || event.status === "ARCHIVED") {
    await deleteEventVotingCodes(event._id);
    throw new HttpError(
      409,
      `Event "${event.name}" is ${event.status.toLowerCase()}. OTP codes are not allowed for completed events.`,
    );
  }

  return event;
}
