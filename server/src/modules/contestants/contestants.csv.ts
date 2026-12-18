import { parse } from "csv-parse/sync";
import type { InfoRecord } from "csv-parse";

export const MAX_CONTESTANT_ROWS = 5_000;
const MAX_RECORD_SIZE = 64 * 1024;

export type ContestantCategory = "KING" | "QUEEN";

export interface ImportMajor {
  id: string;
  name: string;
  code: string;
}

export interface NewContestant {
  bibNumber: string;
  name: string;
  majorId: string;
  category: ContestantCategory;
}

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

export interface ParsedContestantCsv {
  rows: Array<{
    preview: ContestantPreviewRow;
    candidate?: NewContestant;
  }>;
  bibNumbers: string[];
}

export interface ContestantPreview {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  rows: ContestantPreviewRow[];
  normalizedRecords: NewContestant[];
}

export class ContestantCsvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContestantCsvValidationError";
  }
}

function normalizeMajor(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function normalizeHeader(value: string): string {
  return value.trim().toLocaleLowerCase("en-US").replace(/\s+/g, "_");
}

function isControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint === undefined || codePoint < 32 || codePoint === 127;
  });
}

function buildMajorIndex(majors: ImportMajor[]): Map<string, ImportMajor | null> {
  const index = new Map<string, ImportMajor | null>();
  for (const major of majors) {
    for (const label of [major.name, major.code]) {
      const key = normalizeMajor(label);
      const previous = index.get(key);
      if (previous && previous.id !== major.id) index.set(key, null);
      else if (!index.has(key)) index.set(key, major);
    }
  }
  return index;
}

export function parseContestantCsv(
  content: Buffer,
  activeMajors: ImportMajor[],
): ParsedContestantCsv {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    throw new ContestantCsvValidationError("CSV file must use valid UTF-8 encoding");
  }
  if (!text.trim()) throw new ContestantCsvValidationError("CSV file is empty");
  if (text.includes("\u0000")) throw new ContestantCsvValidationError("CSV file contains invalid characters");

  // Normalize physical newline variants before parsing so the parser's line
  // counter advances once per physical line, including inside quoted fields.
  const normalizedText = text.replace(/\r\n?/g, "\n");
  let parsedRecords: string[][];
  let parsedRecordCount = 0;
  try {
    parsedRecords = parse(normalizedText, {
      bom: true,
      columns: false,
      cast: false,
      info: true,
      raw: true,
      skip_empty_lines: false,
      relax_column_count: true,
      max_record_size: MAX_RECORD_SIZE,
      on_record(record) {
        parsedRecordCount += 1;
        if (parsedRecordCount > MAX_CONTESTANT_ROWS + 1) {
          throw new ContestantCsvValidationError(
            `CSV cannot contain more than ${MAX_CONTESTANT_ROWS} data rows`,
          );
        }
        return record;
      },
    });
  } catch (error: unknown) {
    if (error instanceof ContestantCsvValidationError) throw error;
    throw new ContestantCsvValidationError("CSV structure is malformed");
  }
  const records = parsedRecords as unknown as Array<{
    record: string[];
    info: InfoRecord;
  }>;
  if (records.length < 2) {
    throw new ContestantCsvValidationError("CSV must include a header and at least one data row");
  }

  const headerRecord = records[0];
  const header = headerRecord?.record;
  if (!header) throw new ContestantCsvValidationError("CSV header is missing");
  const normalizedHeaders = header.map(normalizeHeader);
  if (normalizedHeaders.some((value) => value.length === 0)) {
    throw new ContestantCsvValidationError("CSV header contains an empty column");
  }
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new ContestantCsvValidationError("CSV contains duplicate column headers");
  }

  const required = ["bib_number", "name", "major", "category"] as const;
  const positions = new Map(normalizedHeaders.map((value, index) => [value, index]));
  const missing = required.filter((column) => !positions.has(column));
  if (missing.length > 0) {
    throw new ContestantCsvValidationError(`CSV is missing required columns: ${missing.join(", ")}`);
  }

  const dataRecords = records.slice(1);
  if (dataRecords.length > MAX_CONTESTANT_ROWS) {
    throw new ContestantCsvValidationError(`CSV cannot contain more than ${MAX_CONTESTANT_ROWS} data rows`);
  }
  const majorIndex = buildMajorIndex(activeMajors);
  const rowData: ParsedContestantCsv["rows"] = dataRecords.map(({ record, info }) => {
    const raw = info.raw ?? "";
    const newlineCount = (raw.match(/\n/g) ?? []).length;
    const trailingNewline = raw.endsWith("\n") ? 1 : 0;
    const rowNumber = info.lines - newlineCount + trailingNewline;
    const errors: string[] = [];
    if (record.length !== normalizedHeaders.length) {
      errors.push("Row has a different number of fields than the header");
    }
    const valueAt = (column: (typeof required)[number]): string => {
      const columnIndex = positions.get(column);
      return columnIndex === undefined ? "" : (record[columnIndex] ?? "").trim();
    };

    const bibNumber = valueAt("bib_number");
    const name = valueAt("name").replace(/\s+/g, " ");
    const majorValue = valueAt("major");
    const categoryValue = valueAt("category").toUpperCase();

    if (!bibNumber) errors.push("Bib Number is required");
    if (bibNumber.length > 100) errors.push("Bib Number must be 100 characters or fewer");
    if (isControlCharacter(bibNumber)) errors.push("Bib Number contains invalid characters");
    if (!name) errors.push("Name is required");
    if (name.length > 255) errors.push("Name must be 255 characters or fewer");
    if (isControlCharacter(name)) errors.push("Name contains invalid characters");

    const majorMatch = majorIndex.get(normalizeMajor(majorValue));
    if (!majorValue || majorMatch === undefined) {
      errors.push("Major must match an active major name or code");
    } else if (majorMatch === null) {
      errors.push("Major value is ambiguous; use a unique active major name or code");
    }

    const category: ContestantCategory | undefined = categoryValue === "KING" || categoryValue === "QUEEN"
      ? categoryValue
      : undefined;
    if (!category) errors.push("Category must be KING or QUEEN");

    const preview: ContestantPreviewRow = {
      rowNumber,
      bibNumber,
      name,
      major: majorMatch && majorMatch !== null ? majorMatch.name : majorValue,
      category: category ?? categoryValue,
      valid: false,
      duplicate: false,
      errors,
    };
    const candidate =
      errors.length === 0 && majorMatch && category
        ? { bibNumber, name, majorId: majorMatch.id, category }
        : undefined;
    return candidate ? { preview, candidate } : { preview };
  });

  const bibRows = new Map<string, number[]>();
  for (const row of rowData) {
    if (!row.preview.bibNumber) continue;
    const entries = bibRows.get(row.preview.bibNumber) ?? [];
    entries.push(row.preview.rowNumber);
    bibRows.set(row.preview.bibNumber, entries);
  }
  for (const row of rowData) {
    const duplicates = bibRows.get(row.preview.bibNumber) ?? [];
    if (duplicates.length < 2) continue;
    row.preview.duplicate = true;
    row.preview.errors.push(
      `Bib Number is duplicated in this CSV on row${duplicates.length === 2 ? "" : "s"} ${duplicates.filter((number) => number !== row.preview.rowNumber).join(", ")}`,
    );
    delete row.candidate;
  }

  return {
    rows: rowData,
    bibNumbers: [...bibRows.keys()],
  };
}

export function finalizeContestantPreview(
  parsed: ParsedContestantCsv,
  existingBibNumbers: ReadonlySet<string>,
): ContestantPreview {
  const rows = parsed.rows.map(({ preview, candidate }) => {
    const row = { ...preview, errors: [...preview.errors] };
    if (row.bibNumber && existingBibNumbers.has(row.bibNumber)) {
      row.duplicate = true;
      row.errors.push("Bib Number already exists");
    }
    row.valid = row.errors.length === 0 && candidate !== undefined;
    return { row, candidate };
  });
  const normalizedRecords = rows.flatMap(({ row, candidate }) =>
    row.valid && candidate ? [candidate] : [],
  );
  const duplicateRows = rows.filter(({ row }) => row.duplicate).length;
  const validRows = normalizedRecords.length;

  return {
    totalRows: rows.length,
    validRows,
    invalidRows: rows.length - validRows,
    duplicateRows,
    rows: rows.map(({ row }) => row),
    normalizedRecords,
  };
}
