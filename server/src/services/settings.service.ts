import { SystemSettingsModel, type ISystemSettings } from "../models/index.js";

export async function getOrCreateSettings(): Promise<ISystemSettings> {
  const existing = await SystemSettingsModel.findById("singleton").lean<ISystemSettings | null>();
  if (existing) return existing;
  return SystemSettingsModel.findOneAndUpdate(
    { _id: "singleton" },
    { $setOnInsert: { _id: "singleton" } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean<ISystemSettings>();
}
