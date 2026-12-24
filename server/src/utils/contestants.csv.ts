import { parse } from "csv-parse/sync";
import type { InfoRecord } from "csv-parse";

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

export interface MajorEventCandidateRecord {
  bibNumber: string;
  rollNumber: string;
  name: string;
  majorId: string;
  majorCode: string;
  majorName: string;
  category: ContestantCategory;
}

export interface MajorEventPreviewRow {
  rowNumber: number;
  serialNo: string;
  rollNumber: string;
  name: string;
  major: string;
  majorSource: "ROLL_NUMBER" | "FALLBACK" | "MISSING";
  category: ContestantCategory;
  valid: boolean;
  duplicate: boolean;
  errors: string[];
}

export interface MajorEventCsvPreview {
  category: ContestantCategory;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  rows: MajorEventPreviewRow[];
  normalizedRecords: MajorEventCandidateRecord[];
}

function normalizeMajorEventHeader(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("en-US")
    .replace(/\./g, "")
    .replace(/\s+/g, "_");
}

const MAJOR_EVENT_COLUMN_ALIASES: Record<"serial_no" | "roll_no" | "name", readonly string[]> = {
  serial_no: ["serial_no", "serial_number", "serial"],
  roll_no: ["roll_no", "roll_number", "roll"],
  name: ["name", "full_name"],
};

export function extractMajorFromRollNumber(
  rollNumber: string,
  activeMajors: ImportMajor[],
): ImportMajor | null {
  const index = buildMajorIndex(activeMajors);
  const trimmed = rollNumber.trim();
  if (!trimmed) return null;

  // Prefer structured <year>.<major>-<number> format (e.g. V.IT-3, III.CE-12)
  const structured = /^[^.\-\s/]+\.([A-Za-z0-9_]+)[-\s/]+\d+$/.exec(trimmed);
  if (structured?.[1]) {
    const match = index.get(normalizeMajor(structured[1]));
    if (match) return match;
  }

  // Fallback: inspect delimited tokens (skip pure digits / Roman year prefixes if ambiguous)
  const tokens = trimmed
    .split(/[.\-/\s_]+/)
    .map((t) => normalizeMajor(t))
    .filter((t) => t.length > 0 && !/^\d+$/.test(t));

  const romanYears = new Set(["i", "ii", "iii", "iv", "v", "vi"]);
  const matched = new Map<string, ImportMajor>();
  for (const token of tokens) {
    if (romanYears.has(token)) continue;
    const found = index.get(token);
    if (found) matched.set(found.id, found);
  }
  if (matched.size === 1) {
    return [...matched.values()][0] ?? null;
  }
  return null;
}

export function parseMajorEventCsv(
  content: Buffer,
  activeMajors: ImportMajor[],
  category: ContestantCategory,
  fallbackMajorId?: string,
  inactiveMajors: ImportMajor[] = [],
): MajorEventCsvPreview {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    throw new ContestantCsvValidationError("CSV file must use valid UTF-8 encoding");
  }
  if (!text.trim()) throw new ContestantCsvValidationError("CSV file is empty");
  if (text.includes("\u0000")) throw new ContestantCsvValidationError("CSV file contains invalid characters");

  const normalizedText = text.replace(/\r\n?/g, "\n");
  let parsedRecords: string[][];
  try {
    parsedRecords = parse(normalizedText, {
      bom: true,
      columns: false,
      cast: false,
      info: true,
      raw: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: MAX_RECORD_SIZE,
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

  const header = records[0]?.record;
  if (!header) throw new ContestantCsvValidationError("CSV header is missing");
  const normalizedHeaders = header.map(normalizeMajorEventHeader);
  if (normalizedHeaders.some((value) => value.length === 0)) {
    throw new ContestantCsvValidationError("CSV header contains an empty column");
  }
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new ContestantCsvValidationError("CSV contains duplicate column headers");
  }

  const positions = new Map<string, number>();
  for (const canonical of ["serial_no", "roll_no", "name"] as const) {
    const idx = normalizedHeaders.findIndex((h) => MAJOR_EVENT_COLUMN_ALIASES[canonical].includes(h));
    if (idx >= 0) positions.set(canonical, idx);
  }
  const missingLabels: string[] = [];
  if (!positions.has("serial_no")) missingLabels.push("Serial No.");
  if (!positions.has("roll_no")) missingLabels.push("Roll No.");
  if (!positions.has("name")) missingLabels.push("Name");
  if (missingLabels.length > 0) {
    throw new ContestantCsvValidationError(
      `CSV is missing required columns: ${missingLabels.join(", ")} (expected Serial No., Roll No., Name)`,
    );
  }

  const fallbackMajor = fallbackMajorId
    ? activeMajors.find((m) => m.id === fallbackMajorId) ?? null
    : null;

  const rowData: Array<{ preview: MajorEventPreviewRow; candidate?: MajorEventCandidateRecord }> = records
    .slice(1)
    .map(({ record, info }) => {
      const raw = info.raw ?? "";
      const newlineCount = (raw.match(/\n/g) ?? []).length;
      const trailingNewline = raw.endsWith("\n") ? 1 : 0;
      const rowNumber = info.lines - newlineCount + trailingNewline;
      const errors: string[] = [];
      if (record.length !== normalizedHeaders.length) {
        errors.push("Row has a different number of fields than the header");
      }

      const valueAt = (key: "serial_no" | "roll_no" | "name"): string => {
        const idx = positions.get(key);
        return idx === undefined ? "" : (record[idx] ?? "").trim();
      };

      const serialNo = valueAt("serial_no").replace(/^#/, "").trim();
      const rollNumber = valueAt("roll_no").toUpperCase();
      const name = valueAt("name").replace(/\s+/g, " ");

      if (!serialNo) errors.push("Serial No. is required");
      if (serialNo.length > 50) errors.push("Serial No. must be 50 characters or fewer");
      if (isControlCharacter(serialNo)) errors.push("Serial No. contains invalid characters");

      if (!rollNumber) errors.push("Roll No. is required");
      if (rollNumber.length > 100) errors.push("Roll No. must be 100 characters or fewer");
      if (isControlCharacter(rollNumber)) errors.push("Roll No. contains invalid characters");

      if (!name) errors.push("Name is required");
      if (name.length > 255) errors.push("Name must be 255 characters or fewer");
      if (isControlCharacter(name)) errors.push("Name contains invalid characters");

      const derived = extractMajorFromRollNumber(rollNumber, activeMajors);
      const inactiveMatch =
        !derived && inactiveMajors.length > 0
          ? extractMajorFromRollNumber(rollNumber, inactiveMajors)
          : null;
      const resolvedMajor = derived ?? (inactiveMatch ? null : fallbackMajor);
      const majorSource: MajorEventPreviewRow["majorSource"] = derived
        ? "ROLL_NUMBER"
        : inactiveMatch
          ? "MISSING"
          : fallbackMajor
            ? "FALLBACK"
            : "MISSING";

      if (inactiveMatch) {
        errors.push(
          `Roll No. references inactive major ${inactiveMatch.code} (${inactiveMatch.name}); activate the major or correct the Roll No.`,
        );
      } else if (!resolvedMajor) {
        errors.push(
          "Could not derive an active major from Roll No.; select a fallback major or include the major code (e.g. V.IT-3)",
        );
      }

      const preview: MajorEventPreviewRow = {
        rowNumber,
        serialNo,
        rollNumber,
        name,
        major: resolvedMajor
          ? `${resolvedMajor.code} (${resolvedMajor.name})`
          : inactiveMatch
            ? `${inactiveMatch.code} (${inactiveMatch.name}) [inactive]`
            : "Unresolved",
        majorSource,
        category,
        valid: false,
        duplicate: false,
        errors,
      };
      const candidate: MajorEventCandidateRecord | undefined =
        errors.length === 0 && resolvedMajor
          ? {
              bibNumber: serialNo,
              rollNumber,
              name,
              majorId: resolvedMajor.id,
              majorCode: resolvedMajor.code,
              majorName: resolvedMajor.name,
              category,
            }
          : undefined;
      return candidate ? { preview, candidate } : { preview };
    });

  // Check duplicate (majorId, serialNo) and duplicate rollNumber within the CSV
  const serialByMajorRows = new Map<string, number[]>();
  const rollRows = new Map<string, number[]>();
  for (const entry of rowData) {
    if (entry.candidate) {
      const key = `${entry.candidate.majorId}:${entry.candidate.bibNumber.toLowerCase()}`;
      const list = serialByMajorRows.get(key) ?? [];
      list.push(entry.preview.rowNumber);
      serialByMajorRows.set(key, list);
    }
    if (entry.preview.rollNumber) {
      const list = rollRows.get(entry.preview.rollNumber) ?? [];
      list.push(entry.preview.rowNumber);
      rollRows.set(entry.preview.rollNumber, list);
    }
  }

  for (const entry of rowData) {
    if (entry.candidate) {
      const key = `${entry.candidate.majorId}:${entry.candidate.bibNumber.toLowerCase()}`;
      const dupes = serialByMajorRows.get(key) ?? [];
      if (dupes.length > 1) {
        entry.preview.duplicate = true;
        entry.preview.errors.push(
          `Serial No. is duplicated for ${entry.candidate.majorCode} on row${dupes.length === 2 ? "" : "s"} ${dupes.filter((n) => n !== entry.preview.rowNumber).join(", ")}`,
        );
        delete entry.candidate;
      }
    }
    const rollDupes = rollRows.get(entry.preview.rollNumber) ?? [];
    if (entry.preview.rollNumber && rollDupes.length > 1) {
      entry.preview.duplicate = true;
      entry.preview.errors.push(
        `Roll No. is duplicated in this CSV on row${rollDupes.length === 2 ? "" : "s"} ${rollDupes.filter((n) => n !== entry.preview.rowNumber).join(", ")}`,
      );
      delete entry.candidate;
    }
    entry.preview.valid = entry.preview.errors.length === 0 && entry.candidate !== undefined;
  }

  const normalizedRecords = rowData.flatMap((entry) =>
    entry.preview.valid && entry.candidate ? [entry.candidate] : [],
  );
  const validRows = normalizedRecords.length;
  const duplicateRows = rowData.filter((entry) => entry.preview.duplicate).length;

  return {
    category,
    totalRows: rowData.length,
    validRows,
    invalidRows: rowData.length - validRows,
    duplicateRows,
    rows: rowData.map((entry) => entry.preview),
    normalizedRecords,
  };
}

export interface MajorCategoryStatSummary {
  majorId: string;
  majorCode: string;
  majorName: string;
  boyCount: number;
  girlCount: number;
}

export interface MajorCategoryCsvPreview {
  filename: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  boyCount: number;
  girlCount: number;
  majorStats: MajorCategoryStatSummary[];
  rows: MajorEventPreviewRow[];
  normalizedRecords: MajorEventCandidateRecord[];
}

const MAJOR_CATEGORY_COLUMN_ALIASES: Record<
  "serial_no" | "roll_no" | "name" | "gender" | "major",
  readonly string[]
> = {
  serial_no: ["serial_no", "serial_number", "serial", "bib_number", "bib", "no"],
  roll_no: ["roll_no", "roll_number", "roll"],
  name: ["name", "full_name"],
  gender: ["gender", "category", "sex", "type"],
  major: ["major", "major_code", "major_name", "department"],
};

function parseCandidateGender(raw: string): ContestantCategory | null {
  const value = raw.trim().toUpperCase();
  if (value === "BOY" || value === "BOYS" || value === "MALE" || value === "M" || value === "KING") {
    return "KING";
  }
  if (
    value === "GIRL" ||
    value === "GIRLS" ||
    value === "FEMALE" ||
    value === "F" ||
    value === "QUEEN"
  ) {
    return "QUEEN";
  }
  return null;
}

export function parseMajorCategoryCsv(
  content: Buffer,
  activeMajors: ImportMajor[],
  inactiveMajors: ImportMajor[] = [],
  filename = "candidates.csv",
): MajorCategoryCsvPreview {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    throw new ContestantCsvValidationError("CSV file must use valid UTF-8 encoding");
  }
  if (!text.trim()) throw new ContestantCsvValidationError("CSV file is empty");
  if (text.includes("\u0000")) {
    throw new ContestantCsvValidationError("CSV file contains invalid characters");
  }

  const normalizedText = text.replace(/\r\n?/g, "\n");
  let parsedRecords: string[][];
  try {
    parsedRecords = parse(normalizedText, {
      bom: true,
      columns: false,
      cast: false,
      info: true,
      raw: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: MAX_RECORD_SIZE,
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

  const header = records[0]?.record;
  if (!header) throw new ContestantCsvValidationError("CSV header is missing");
  const normalizedHeaders = header.map(normalizeMajorEventHeader);
  if (normalizedHeaders.some((value) => value.length === 0)) {
    throw new ContestantCsvValidationError("CSV header contains an empty column");
  }
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new ContestantCsvValidationError("CSV contains duplicate column headers");
  }

  const positions = new Map<string, number>();
  for (const canonical of ["serial_no", "roll_no", "name", "gender", "major"] as const) {
    const idx = normalizedHeaders.findIndex((h) =>
      MAJOR_CATEGORY_COLUMN_ALIASES[canonical].includes(h),
    );
    if (idx >= 0) positions.set(canonical, idx);
  }
  const missingLabels: string[] = [];
  if (!positions.has("serial_no")) missingLabels.push("Serial No.");
  if (!positions.has("roll_no")) missingLabels.push("Roll No.");
  if (!positions.has("name")) missingLabels.push("Name");
  if (!positions.has("gender")) missingLabels.push("Gender/Category");
  if (missingLabels.length > 0) {
    throw new ContestantCsvValidationError(
      `CSV is missing required columns: ${missingLabels.join(", ")} (expected Serial No., Roll No., Name, Gender)`,
    );
  }

  const activeMajorIndex = buildMajorIndex(activeMajors);
  const inactiveMajorIndex = buildMajorIndex(inactiveMajors);
  const rowData: Array<{ preview: MajorEventPreviewRow; candidate?: MajorEventCandidateRecord }> =
    records.slice(1).map(({ record, info }) => {
      const raw = info.raw ?? "";
      const newlineCount = (raw.match(/\n/g) ?? []).length;
      const trailingNewline = raw.endsWith("\n") ? 1 : 0;
      const rowNumber = info.lines - newlineCount + trailingNewline;
      const errors: string[] = [];
      if (record.length !== normalizedHeaders.length) {
        errors.push("Row has a different number of fields than the header");
      }

      const valueAt = (key: "serial_no" | "roll_no" | "name" | "gender" | "major"): string => {
        const idx = positions.get(key);
        return idx === undefined ? "" : (record[idx] ?? "").trim();
      };

      const serialNo = valueAt("serial_no").replace(/^#/, "").trim();
      const rollNumber = valueAt("roll_no").toUpperCase();
      const name = valueAt("name").replace(/\s+/g, " ");
      const rawGender = valueAt("gender");
      const rawMajor = valueAt("major");
      const category = parseCandidateGender(rawGender);

      if (!serialNo) errors.push("Serial No. is required");
      if (serialNo.length > 50) errors.push("Serial No. must be 50 characters or fewer");
      if (isControlCharacter(serialNo)) errors.push("Serial No. contains invalid characters");

      if (!rollNumber) errors.push("Roll No. is required");
      if (rollNumber.length > 100) errors.push("Roll No. must be 100 characters or fewer");
      if (isControlCharacter(rollNumber)) errors.push("Roll No. contains invalid characters");

      if (!name) errors.push("Name is required");
      if (name.length > 255) errors.push("Name must be 255 characters or fewer");
      if (isControlCharacter(name)) errors.push("Name contains invalid characters");

      if (!category) {
        errors.push("Gender/Category must be Boy/King or Girl/Queen");
      }

      let resolvedMajor: ImportMajor | null = null;
      let inactiveMatch: ImportMajor | null = null;
      let majorSource: MajorEventPreviewRow["majorSource"] = "MISSING";

      if (rawMajor) {
        const explicitMatch = activeMajorIndex.get(normalizeMajor(rawMajor));
        if (explicitMatch === null) {
          errors.push("Major value is ambiguous; use a unique active major name or code");
        } else if (explicitMatch) {
          resolvedMajor = explicitMatch;
          majorSource = "FALLBACK";
        } else {
          const inactiveExplicit = inactiveMajorIndex.get(normalizeMajor(rawMajor));
          if (inactiveExplicit) {
            inactiveMatch = inactiveExplicit;
            errors.push(
              `Major ${inactiveExplicit.code} (${inactiveExplicit.name}) is inactive; activate it or correct the Major value`,
            );
          } else {
            errors.push("Major must match an active major name or code");
          }
        }
      } else {
        const derived = rollNumber ? extractMajorFromRollNumber(rollNumber, activeMajors) : null;
        inactiveMatch =
          !derived && rollNumber && inactiveMajors.length > 0
            ? extractMajorFromRollNumber(rollNumber, inactiveMajors)
            : null;
        if (derived) {
          resolvedMajor = derived;
          majorSource = "ROLL_NUMBER";
        } else if (inactiveMatch) {
          errors.push(
            `Roll No. references inactive major ${inactiveMatch.code} (${inactiveMatch.name}); activate the major or correct the Roll No.`,
          );
        } else {
          errors.push(
            "Could not derive an active major from Roll No.; include the major code (e.g. V.IT-3) or add a Major column",
          );
        }
      }

      const preview: MajorEventPreviewRow = {
        rowNumber,
        serialNo,
        rollNumber,
        name,
        major: resolvedMajor
          ? `${resolvedMajor.code} (${resolvedMajor.name})`
          : inactiveMatch
            ? `${inactiveMatch.code} (${inactiveMatch.name}) [inactive]`
            : rawMajor || "Unresolved",
        majorSource,
        category: category ?? "KING",
        valid: false,
        duplicate: false,
        errors,
      };
      const candidate: MajorEventCandidateRecord | undefined =
        errors.length === 0 && category && resolvedMajor
          ? {
              bibNumber: serialNo,
              rollNumber,
              name,
              majorId: resolvedMajor.id,
              majorCode: resolvedMajor.code,
              majorName: resolvedMajor.name,
              category,
            }
          : undefined;
      return candidate ? { preview, candidate } : { preview };
    });

  const serialByMajorCategoryRows = new Map<string, number[]>();
  const rollRows = new Map<string, number[]>();
  for (const entry of rowData) {
    if (entry.candidate) {
      const key = `${entry.candidate.majorId}:${entry.candidate.category}:${entry.candidate.bibNumber.toLowerCase()}`;
      const list = serialByMajorCategoryRows.get(key) ?? [];
      list.push(entry.preview.rowNumber);
      serialByMajorCategoryRows.set(key, list);
    }
    if (entry.preview.rollNumber) {
      const list = rollRows.get(entry.preview.rollNumber) ?? [];
      list.push(entry.preview.rowNumber);
      rollRows.set(entry.preview.rollNumber, list);
    }
  }

  for (const entry of rowData) {
    if (entry.candidate) {
      const key = `${entry.candidate.majorId}:${entry.candidate.category}:${entry.candidate.bibNumber.toLowerCase()}`;
      const dupes = serialByMajorCategoryRows.get(key) ?? [];
      if (dupes.length > 1) {
        const label = entry.candidate.category === "KING" ? "Boy/King" : "Girl/Queen";
        entry.preview.duplicate = true;
        entry.preview.errors.push(
          `Serial No. is duplicated for ${entry.candidate.majorCode} ${label} on row${dupes.length === 2 ? "" : "s"} ${dupes.filter((n) => n !== entry.preview.rowNumber).join(", ")}`,
        );
        delete entry.candidate;
      }
    }
    const rollDupes = rollRows.get(entry.preview.rollNumber) ?? [];
    if (entry.preview.rollNumber && rollDupes.length > 1) {
      entry.preview.duplicate = true;
      entry.preview.errors.push(
        `Roll No. is duplicated in this CSV on row${rollDupes.length === 2 ? "" : "s"} ${rollDupes.filter((n) => n !== entry.preview.rowNumber).join(", ")}`,
      );
      delete entry.candidate;
    }
    entry.preview.valid = entry.preview.errors.length === 0 && entry.candidate !== undefined;
  }

  const normalizedRecords = rowData.flatMap((entry) =>
    entry.preview.valid && entry.candidate ? [entry.candidate] : [],
  );
  const boyCount = normalizedRecords.filter((r) => r.category === "KING").length;
  const girlCount = normalizedRecords.filter((r) => r.category === "QUEEN").length;
  const validRows = normalizedRecords.length;
  const duplicateRows = rowData.filter((entry) => entry.preview.duplicate).length;

  const statsMap = new Map<string, MajorCategoryStatSummary>();
  for (const record of normalizedRecords) {
    const stat = statsMap.get(record.majorId) ?? {
      majorId: record.majorId,
      majorCode: record.majorCode,
      majorName: record.majorName,
      boyCount: 0,
      girlCount: 0,
    };
    if (record.category === "KING") stat.boyCount += 1;
    else stat.girlCount += 1;
    statsMap.set(record.majorId, stat);
  }
  const majorStats = [...statsMap.values()].sort((a, b) =>
    a.majorCode.localeCompare(b.majorCode),
  );

  return {
    filename: filename.slice(0, 255),
    totalRows: rowData.length,
    validRows,
    invalidRows: rowData.length - validRows,
    duplicateRows,
    boyCount,
    girlCount,
    majorStats,
    rows: rowData.map((entry) => entry.preview),
    normalizedRecords,
  };
}
