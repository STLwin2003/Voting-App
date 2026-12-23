import { SystemSettingsModel, type ISystemSettings } from "../models/index.js";

export async function getOrCreateSettings(): Promise<ISystemSettings> {
  let doc = await SystemSettingsModel.findById("singleton").lean<ISystemSettings | null>();
  if (!doc) {
    const created = await SystemSettingsModel.create({ _id: "singleton" });
    doc = created.toObject() as ISystemSettings;
  }
  return doc;
}
