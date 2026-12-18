import { randomBytes } from "node:crypto";
import type { NewContestant } from "./contestants.csv.js";

const PREVIEW_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_PREVIEWS = 200;
const MAX_PENDING_PREVIEW_ROWS = 25_000;

interface StoredPreview {
  ownerId: string;
  expiresAt: number;
  records: NewContestant[];
}

export class PreviewStoreCapacityError extends Error {
  constructor() {
    super("Too many pending import previews");
    this.name = "PreviewStoreCapacityError";
  }
}

export class PreviewBatchStore {
  private readonly batches = new Map<string, StoredPreview>();

  constructor(private readonly now: () => number = Date.now) {}

  save(ownerId: string, records: NewContestant[]): string {
    this.removeExpired();
    const pendingRows = [...this.batches.values()].reduce(
      (total, batch) => total + batch.records.length,
      0,
    );
    if (
      this.batches.size >= MAX_PENDING_PREVIEWS ||
      pendingRows + records.length > MAX_PENDING_PREVIEW_ROWS
    ) {
      throw new PreviewStoreCapacityError();
    }
    const batchId = randomBytes(32).toString("base64url");
    this.batches.set(batchId, {
      ownerId,
      expiresAt: this.now() + PREVIEW_TTL_MS,
      records: records.map((record) => ({ ...record })),
    });
    return batchId;
  }

  consume(batchId: string, ownerId: string): NewContestant[] | undefined {
    this.removeExpired();
    const batch = this.batches.get(batchId);
    if (!batch || batch.ownerId !== ownerId) return undefined;
    this.batches.delete(batchId);
    return batch.records.map((record) => ({ ...record }));
  }

  private removeExpired(): void {
    const now = this.now();
    for (const [batchId, batch] of this.batches) {
      if (batch.expiresAt <= now) this.batches.delete(batchId);
    }
  }
}

export const previewBatchStore = new PreviewBatchStore();
