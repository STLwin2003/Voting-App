import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { parseOptionalSmtpEnvironment } from "../config/mongo.js";
import { ActivityLogModel, SystemSettingsModel, type ISystemSettings } from "../models/index.js";
import { emitElectionUpdated } from "../realtime/socket.js";
import { getOrCreateSettings } from "../services/settings.service.js";
import { HttpError } from "../utils/http-error.js";

const settingsPatchSchema = z
  .object({
    enforceOneVotePerEmail: z.boolean().optional(),
    privacyBlurDefault: z.boolean().optional(),
    hideLiveVoteCounts: z.boolean().optional(),
    votingSystemLocked: z.boolean().optional(),
    redAlertSoundEnabled: z.boolean().optional(),
    redAlertVolume: z.number().finite().min(0).max(100).optional(),
    redAlertFinalTenOnly: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one setting");

export const getSettings: RequestHandler = async (_req, res) => {
  const s = await getOrCreateSettings();
  res.json({
    success: true,
    settings: {
      enforceOneVotePerEmail: s.enforceOneVotePerEmail,
      privacyBlurDefault: s.privacyBlurDefault,
      hideLiveVoteCounts: s.hideLiveVoteCounts,
      votingSystemLocked: s.votingSystemLocked,
      redAlertSoundEnabled: s.redAlertSoundEnabled ?? true,
      redAlertVolume: s.redAlertVolume ?? 70,
      redAlertFinalTenOnly: s.redAlertFinalTenOnly ?? true,
      updatedBy: s.updatedBy ? s.updatedBy.toString() : null,
      updatedAt: s.updatedAt.toISOString(),
      emailOtpEnabled: parseOptionalSmtpEnvironment() !== null,
      enforceOneVotePerEmailSupported: true,
    },
  });
};

export const updateSettings: RequestHandler = async (req, res) => {
  const parsed = settingsPatchSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid system settings payload");
  await getOrCreateSettings();
  const updated = await SystemSettingsModel.findByIdAndUpdate(
    "singleton",
    {
      $set: {
        ...parsed.data,
        updatedBy: new mongoose.Types.ObjectId(req.mongoUser!.id),
      },
    },
    { new: true },
  ).lean<ISystemSettings>();

  if (!updated) throw new Error("Failed to update settings");
  await ActivityLogModel.create({
    kind: "SETTINGS_UPDATED",
    title: "System settings updated",
    subtitle: `Updated by ${req.mongoUser!.name}`,
    sessionId: null,
    at: new Date(),
  });
  emitElectionUpdated("settings_updated");
  res.json({
    success: true,
    settings: {
      enforceOneVotePerEmail: updated.enforceOneVotePerEmail,
      privacyBlurDefault: updated.privacyBlurDefault,
      hideLiveVoteCounts: updated.hideLiveVoteCounts,
      votingSystemLocked: updated.votingSystemLocked,
      redAlertSoundEnabled: updated.redAlertSoundEnabled ?? true,
      redAlertVolume: updated.redAlertVolume ?? 70,
      redAlertFinalTenOnly: updated.redAlertFinalTenOnly ?? true,
      updatedBy: updated.updatedBy ? updated.updatedBy.toString() : null,
      updatedAt: updated.updatedAt.toISOString(),
      emailOtpEnabled: parseOptionalSmtpEnvironment() !== null,
      enforceOneVotePerEmailSupported: true,
    },
  });
};
