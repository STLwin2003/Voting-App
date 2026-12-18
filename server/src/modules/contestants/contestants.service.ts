import { HttpError } from "../../utils/http-error.js";
import {
  finalizeContestantPreview,
  parseContestantCsv,
} from "./contestants.csv.js";
import type { ContestantPreview } from "./contestants.csv.js";
import type { ContestantRepository } from "./contestants.repository.js";
import {
  ExistingBibNumberImportError,
  InactiveMajorImportError,
} from "./contestants.repository.js";
import { PreviewBatchStore, PreviewStoreCapacityError } from "./preview-batch.store.js";
import { normalizedContestantBatchSchema } from "./contestants.schemas.js";

export interface ContestantPreviewResponse extends ContestantPreview {
  batchId?: string;
}

export class ContestantImportService {
  constructor(
    private readonly repository: ContestantRepository,
    private readonly previewStore: PreviewBatchStore,
  ) {}

  async preview(file: Buffer, userId: string): Promise<ContestantPreviewResponse> {
    const activeMajors = await this.repository.listActiveMajors();
    const parsed = parseContestantCsv(file, activeMajors);
    const existingBibNumbers = await this.repository.findExistingBibNumbers(parsed.bibNumbers);
    const preview = finalizeContestantPreview(parsed, new Set(existingBibNumbers));

    if (preview.normalizedRecords.length === 0) return preview;
    try {
      const batchId = this.previewStore.save(userId, preview.normalizedRecords);
      return { ...preview, batchId };
    } catch (error: unknown) {
      if (error instanceof PreviewStoreCapacityError) {
        throw new HttpError(429, "Too many pending import previews; try again shortly");
      }
      throw error;
    }
  }

  async confirm(batchId: string, userId: string): Promise<{ importedCount: number }> {
    const records = this.previewStore.consume(batchId, userId);
    if (!records) {
      throw new HttpError(409, "Import preview is invalid, expired, or already used");
    }

    const parsedRecords = normalizedContestantBatchSchema.safeParse(records);
    if (!parsedRecords.success) {
      throw new HttpError(409, "Import preview is invalid; upload the CSV again");
    }
    const bibNumbers = parsedRecords.data.map((record) => record.bibNumber);
    if (new Set(bibNumbers).size !== bibNumbers.length) {
      throw new HttpError(409, "Import preview contains duplicate Bib Numbers");
    }

    try {
      const importedCount = await this.repository.insertBatch(parsedRecords.data);
      return { importedCount };
    } catch (error: unknown) {
      if (
        error instanceof InactiveMajorImportError ||
        error instanceof ExistingBibNumberImportError
      ) {
        throw new HttpError(409, error.message);
      }
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505"
      ) {
        throw new HttpError(
          409,
          "A Bib Number was added by another import. Nothing was imported; create a new preview.",
        );
      }
      throw error;
    }
  }
}
