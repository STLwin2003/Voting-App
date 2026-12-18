export type ContestantCategory = "KING" | "QUEEN";

export interface ContestantPreviewRow {
  rowNumber: number;
  bibNumber: string;
  name: string;
  major: string;
  category: string;
  valid: boolean;
  duplicate: boolean;
  errors: string[];
}

export interface NormalizedContestant {
  bibNumber: string;
  name: string;
  majorId: string;
  category: ContestantCategory;
}

export interface ContestantImportPreview {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  rows: ContestantPreviewRow[];
  normalizedRecords: NormalizedContestant[];
  batchId?: string;
}

export interface ContestantRecord {
  id: string;
  bibNumber: string;
  name: string;
  majorId: string;
  majorName: string;
  category: ContestantCategory;
  createdAt: string;
  updatedAt: string;
}

export interface ContestantPage {
  contestants: ContestantRecord[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}
