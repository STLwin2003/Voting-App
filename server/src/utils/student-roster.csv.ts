import { parse } from "csv-parse/sync";
import type { InfoRecord } from "csv-parse";
import { extractYearFromRollNumber, normalizeEmail, normalizeRollNumber } from "../services/election-rules.service.js";
import { normalizeStudentNameForMatch } from "../services/voting-code.service.js";
import {
  extractMajorFromRollNumber,
  type ImportMajor,
} from "./contestants.csv.js";

const MAX_RECORD_SIZE = 64 * 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class StudentRosterCsvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudentRosterCsvValidationError";
  }
}

export interface StudentRosterRecordInput {
  rollNumber: string;
  name: string;
  normalizedName: string;
  email: string | null;
  majorId: string;
  majorCode: string;
  majorName: string;
  yearLabel: string | null;
}

export interface StudentRosterPreviewRow {
  rowNumber: number;
  rollNumber: string;
  name: string;
  email: string;
  major: string;
  majorSource: "COLUMN" | "ROLL_NUMBER" | "MISSING";
  yearLabel: string;
  valid: boolean;
  duplicate: boolean;
  errors: string[];
}

export interface StudentRosterCsvPreview {
  filename: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  rows: StudentRosterPreviewRow[];
  normalizedRecords: StudentRosterRecordInput[];
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("en-US")
    .replace(/\./g, "")
    .replace(/[\s-]+/g, "_");
}

function normalizeMajorKey(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function isControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint === undefined || codePoint < 32 || codePoint === 127;
  });
}

function buildMajorLookup(majors: ImportMajor[]): Map<string, ImportMajor | null> {
  const index = new Map<string, ImportMajor | null>();
  for (const major of majors) {
    for (const label of [major.name, major.code]) {
      const key = normalizeMajorKey(label);
      const prev = index.get(key);
      if (prev && prev.id !== major.id) index.set(key, null);
      else if (!index.has(key)) index.set(key, major);
    }
  }
  return index;
}

const COLUMN_ALIASES: Record<"roll_no" | "name" | "major" | "email" | "year", readonly string[]> = {
  roll_no: ["roll_no", "roll_number", "roll", "student_id", "student_no", "id"],
  name: ["name", "full_name", "student_name"],
  major: ["major", "major_code", "major_name", "department"],
  email: ["email", "student_email", "university_email", "gmail"],
  year: ["year", "academic_year"],
};

export function parseStudentRosterCsv(
  content: Buffer,
  activeMajors: ImportMajor[],
  inactiveMajors: ImportMajor[] = [],
  existingRollNumbers: ReadonlySet<string> = new Set(),
  existingEmails: ReadonlySet<string> = new Set(),
  filename = "students.csv",
): StudentRosterCsvPreview {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    throw new StudentRosterCsvValidationError("CSV file must use valid UTF-8 encoding");
  }
  if (!text.trim()) throw new StudentRosterCsvValidationError("CSV file is empty");
  if (text.includes("\u0000")) {
    throw new StudentRosterCsvValidationError("CSV file contains invalid characters");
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
  } catch (error) {
    if (error instanceof StudentRosterCsvValidationError) throw error;
    throw new StudentRosterCsvValidationError("CSV structure is malformed");
  }

  const records = parsedRecords as unknown as Array<{
    record: string[];
    info: InfoRecord;
  }>;
  if (records.length < 2) {
    throw new StudentRosterCsvValidationError(
      "CSV must include a header and at least one student row",
    );
  }

  const header = records[0]?.record;
  if (!header) throw new StudentRosterCsvValidationError("CSV header is missing");
  const normalizedHeaders = header.map(normalizeHeader);
  if (normalizedHeaders.some((h) => h.length === 0)) {
    throw new StudentRosterCsvValidationError("CSV header contains an empty column");
  }
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new StudentRosterCsvValidationError("CSV contains duplicate column headers");
  }

  const positions = new Map<string, number>();
  for (const canonical of ["roll_no", "name", "major", "email", "year"] as const) {
    const idx = normalizedHeaders.findIndex((h) => COLUMN_ALIASES[canonical].includes(h));
    if (idx >= 0) positions.set(canonical, idx);
  }

  const missing: string[] = [];
  if (!positions.has("roll_no")) missing.push("Roll No. / Student ID");
  if (!positions.has("name")) missing.push("Name");
  if (missing.length > 0) {
    throw new StudentRosterCsvValidationError(
      `CSV is missing required columns: ${missing.join(", ")} (expected Roll No., Name, and optional Major, Email, Year)`,
    );
  }

  const activeMajorIndex = buildMajorLookup(activeMajors);
  const inactiveMajorIndex = buildMajorLookup(inactiveMajors);

  const rowData: Array<{
    preview: StudentRosterPreviewRow;
    record?: StudentRosterRecordInput;
  }> = records.slice(1).map(({ record, info }) => {
    const raw = info.raw ?? "";
    const newlineCount = (raw.match(/\n/g) ?? []).length;
    const trailingNewline = raw.endsWith("\n") ? 1 : 0;
    const rowNumber = info.lines - newlineCount + trailingNewline;
    const errors: string[] = [];
    if (record.length !== normalizedHeaders.length) {
      errors.push("Row has a different number of fields than the header");
    }

    const valueAt = (key: "roll_no" | "name" | "major" | "email" | "year"): string => {
      const idx = positions.get(key);
      return idx === undefined ? "" : (record[idx] ?? "").trim();
    };

    const rawRoll = valueAt("roll_no");
    const rollNumber = normalizeRollNumber(rawRoll.replace(/\s+/g, " "));
    const name = valueAt("name").replace(/\s+/g, " ");
    const rawEmail = valueAt("email");
    const email = rawEmail ? normalizeEmail(rawEmail) : null;
    const rawMajor = valueAt("major");
    const rawYear = valueAt("year");
    const yearLabel = rawYear
      ? rawYear.replace(/\s+/g, " ").toUpperCase()
      : extractYearFromRollNumber(rollNumber);

    if (!rollNumber) errors.push("Roll No. / Student ID is required");
    if (rollNumber.length > 100) errors.push("Roll No. must be 100 characters or fewer");
    if (isControlCharacter(rollNumber)) errors.push("Roll No. contains invalid characters");

    if (!name) errors.push("Name is required");
    if (name.length > 255) errors.push("Name must be 255 characters or fewer");
    if (isControlCharacter(name)) errors.push("Name contains invalid characters");

    if (email !== null) {
      if (email.length > 255) errors.push("Email must be 255 characters or fewer");
      if (isControlCharacter(email) || !EMAIL_PATTERN.test(email)) {
        errors.push("Email address is invalid");
      }
    }

    if (yearLabel && yearLabel.length > 50) {
      errors.push("Year must be 50 characters or fewer");
    }

    let resolvedMajor: ImportMajor | null = null;
    let inactiveMatch: ImportMajor | null = null;
    let majorSource: StudentRosterPreviewRow["majorSource"] = "MISSING";

    if (rawMajor) {
      const match = activeMajorIndex.get(normalizeMajorKey(rawMajor));
      if (match === null) {
        errors.push("Major value is ambiguous; use a unique active major name or code");
      } else if (match) {
        resolvedMajor = match;
        majorSource = "COLUMN";
      } else {
        const inactive = inactiveMajorIndex.get(normalizeMajorKey(rawMajor));
        if (inactive) {
          inactiveMatch = inactive;
          errors.push(`Major ${inactive.code} (${inactive.name}) is inactive`);
        } else {
          errors.push("Major must match an active major name or code");
        }
      }
    } else if (rollNumber) {
      const derived = extractMajorFromRollNumber(rollNumber, activeMajors);
      inactiveMatch =
        !derived && inactiveMajors.length > 0
          ? extractMajorFromRollNumber(rollNumber, inactiveMajors)
          : null;
      if (derived) {
        resolvedMajor = derived;
        majorSource = "ROLL_NUMBER";
      } else if (inactiveMatch) {
        errors.push(
          `Roll No. references inactive major ${inactiveMatch.code} (${inactiveMatch.name})`,
        );
      } else {
        errors.push(
          "Could not derive an active major from Roll No.; add a Major column or use e.g. V.IT-3",
        );
      }
    }

    const preview: StudentRosterPreviewRow = {
      rowNumber,
      rollNumber,
      name,
      email: email ?? "",
      major: resolvedMajor
        ? `${resolvedMajor.code} (${resolvedMajor.name})`
        : inactiveMatch
          ? `${inactiveMatch.code} (${inactiveMatch.name}) [inactive]`
          : rawMajor || "Unresolved",
      majorSource,
      yearLabel: yearLabel ?? "",
      valid: false,
      duplicate: false,
      errors,
    };

    const parsedRecord: StudentRosterRecordInput | undefined =
      errors.length === 0 && resolvedMajor
        ? {
            rollNumber,
            name,
            normalizedName: normalizeStudentNameForMatch(name),
            email,
            majorId: resolvedMajor.id,
            majorCode: resolvedMajor.code,
            majorName: resolvedMajor.name,
            yearLabel: yearLabel ?? null,
          }
        : undefined;

    return parsedRecord ? { preview, record: parsedRecord } : { preview };
  });

  // Duplicate detection within CSV
  const rollRows = new Map<string, number[]>();
  const emailRows = new Map<string, number[]>();
  for (const entry of rowData) {
    if (entry.preview.rollNumber) {
      const list = rollRows.get(entry.preview.rollNumber) ?? [];
      list.push(entry.preview.rowNumber);
      rollRows.set(entry.preview.rollNumber, list);
    }
    if (entry.preview.email) {
      const list = emailRows.get(entry.preview.email) ?? [];
      list.push(entry.preview.rowNumber);
      emailRows.set(entry.preview.email, list);
    }
  }

  for (const entry of rowData) {
    const rollDupes = rollRows.get(entry.preview.rollNumber) ?? [];
    if (entry.preview.rollNumber && rollDupes.length > 1) {
      entry.preview.duplicate = true;
      entry.preview.errors.push(
        `Roll No. is duplicated in this CSV on row${rollDupes.length === 2 ? "" : "s"} ${rollDupes.filter((n) => n !== entry.preview.rowNumber).join(", ")}`,
      );
      delete entry.record;
    }
    if (entry.preview.email) {
      const emailDupes = emailRows.get(entry.preview.email) ?? [];
      if (emailDupes.length > 1) {
        entry.preview.duplicate = true;
        entry.preview.errors.push(
          `Email is duplicated in this CSV on row${emailDupes.length === 2 ? "" : "s"} ${emailDupes.filter((n) => n !== entry.preview.rowNumber).join(", ")}`,
        );
        delete entry.record;
      }
    }
    if (entry.preview.rollNumber && existingRollNumbers.has(entry.preview.rollNumber)) {
      entry.preview.duplicate = true;
      entry.preview.errors.push("Roll No. already exists in the student roster");
      delete entry.record;
    }
    if (entry.preview.email && existingEmails.has(entry.preview.email)) {
      entry.preview.duplicate = true;
      entry.preview.errors.push("Email already exists in the student roster");
      delete entry.record;
    }
    entry.preview.valid = entry.preview.errors.length === 0 && entry.record !== undefined;
  }

  const normalizedRecords = rowData.flatMap((entry) =>
    entry.preview.valid && entry.record ? [entry.record] : [],
  );
  const duplicateRows = rowData.filter((entry) => entry.preview.duplicate).length;

  return {
    filename: filename.slice(0, 255),
    totalRows: rowData.length,
    validRows: normalizedRecords.length,
    invalidRows: rowData.length - normalizedRecords.length,
    duplicateRows,
    rows: rowData.map((entry) => entry.preview),
    normalizedRecords,
  };
}

/**
 * Neutralizes spreadsheet formula injection in CSV export cells.
 */
export function escapeCsvCell(value: string | null | undefined): string {
  const raw = value ?? "";
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}
