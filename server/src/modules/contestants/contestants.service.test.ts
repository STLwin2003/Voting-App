import { describe, expect, it } from "vitest";
import type { ContestantRepository } from "./contestants.repository.js";
import {
  ExistingBibNumberImportError,
  InactiveMajorImportError,
} from "./contestants.repository.js";
import { ContestantImportService } from "./contestants.service.js";
import { PreviewBatchStore } from "./preview-batch.store.js";

const csvFile = Buffer.from(
  "bib_number,name,major,category\n0007,Amara Jones,Computer Science,QUEEN",
  "utf8",
);
const major = {
  id: "0dcf6b04-f963-4f52-91b1-85c4653b472d",
  name: "Computer Science",
  code: "CS",
};

function createFixture(options: { insertError?: Error } = {}) {
  let inserted = 0;
  const repository: ContestantRepository = {
    listActiveMajors: async () => [major],
    findExistingBibNumbers: async () => [],
    insertBatch: async (records) => {
      if (options.insertError) throw options.insertError;
      inserted += records.length;
      return records.length;
    },
    list: async () => ({ contestants: [], total: 0 }),
  };
  const previewStore = new PreviewBatchStore();
  return {
    service: new ContestantImportService(repository, previewStore),
    previewStore,
    inserted: () => inserted,
  };
}

describe("contestant CSV import service", () => {
  it("previews without writing contestant records", async () => {
    const fixture = createFixture();
    const preview = await fixture.service.preview(csvFile, "admin-id");

    expect(preview).toMatchObject({ totalRows: 1, validRows: 1, invalidRows: 0 });
    expect(preview.batchId).toBeDefined();
    expect(preview.normalizedRecords[0]?.bibNumber).toBe("0007");
    expect(fixture.inserted()).toBe(0);
  });

  it("confirms the server-stored batch and consumes it exactly once", async () => {
    const fixture = createFixture();
    const preview = await fixture.service.preview(csvFile, "admin-id");
    const batchId = preview.batchId;
    if (!batchId) throw new Error("Expected a preview batch ID");

    await expect(fixture.service.confirm(batchId, "admin-id")).resolves.toEqual({
      importedCount: 1,
    });
    await expect(fixture.service.confirm(batchId, "admin-id")).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(fixture.inserted()).toBe(1);
  });

  it("rejects missing, expired, and another user's preview IDs", async () => {
    let now = 1_000;
    const store = new PreviewBatchStore(() => now);
    const fixture = createFixture();
    const stored = store.save("owner", [
      { bibNumber: "01", name: "Ada", majorId: major.id, category: "KING" },
    ]);
    expect(store.consume(stored, "other-user")).toBeUndefined();
    now += 10 * 60 * 1000;
    expect(store.consume(stored, "owner")).toBeUndefined();

    await expect(fixture.service.confirm("not-a-batch", "admin-id")).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it("returns a safe conflict if uniqueness changes after preview", async () => {
    const fixture = createFixture({ insertError: new ExistingBibNumberImportError() });
    const preview = await fixture.service.preview(csvFile, "admin-id");
    if (!preview.batchId) throw new Error("Expected a preview batch ID");

    await expect(fixture.service.confirm(preview.batchId, "admin-id")).rejects.toMatchObject({
      statusCode: 409,
      message: "One or more Bib Numbers already exist. Create a new preview.",
    });
  });

  it("rejects confirmation when the selected major became inactive", async () => {
    const fixture = createFixture({ insertError: new InactiveMajorImportError() });
    const preview = await fixture.service.preview(csvFile, "admin-id");
    if (!preview.batchId) throw new Error("Expected a preview batch ID");

    await expect(fixture.service.confirm(preview.batchId, "admin-id")).rejects.toMatchObject({
      statusCode: 409,
      message: "One or more majors are no longer active. Create a new preview.",
    });
    expect(fixture.inserted()).toBe(0);
  });

  it("maps a database unique race to a safe all-or-nothing conflict", async () => {
    const databaseError = Object.assign(new Error("private database detail"), { code: "23505" });
    const fixture = createFixture({ insertError: databaseError });
    const preview = await fixture.service.preview(csvFile, "admin-id");
    if (!preview.batchId) throw new Error("Expected a preview batch ID");

    await expect(fixture.service.confirm(preview.batchId, "admin-id")).rejects.toMatchObject({
      statusCode: 409,
      message:
        "A Bib Number was added by another import. Nothing was imported; create a new preview.",
    });
  });
});
