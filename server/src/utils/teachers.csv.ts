import { parse } from "csv-parse/sync";
import type { InfoRecord } from "csv-parse";

const MAX_RECORD_SIZE = 64 * 1024;

export class TeacherCsvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TeacherCsvValidationError";
  }
}

export interface TeacherRecordInput {
  name: string;
  departmentName: string;
}

export interface TeacherPreviewRow {
  rowNumber: number;
  name: string;
  departmentName: string;
  valid: boolean;
  duplicate: boolean;
  errors: string[];
}

export interface TeacherCsvPreview {
  filename: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  rows: TeacherPreviewRow[];
  normalizedRecords: TeacherRecordInput[];
}

const COLUMN_ALIASES: Record<"name" | "department", readonly string[]> = {
  name: ["name", "teacher_name", "full_name", "faculty_name"],
  department: ["department", "department_name", "dept", "major"],
};

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("en-US")
    .replace(/\./g, "")
    .replace(/[\s-]+/g, "_");
}

function collapseSpaces(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ");
}

function isControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint === undefined || codePoint < 32 || codePoint === 127;
  });
}

export function buildTeacherKey(name: string, departmentName: string): string {
  return `${collapseSpaces(name).toLocaleLowerCase("en-US")}::${collapseSpaces(departmentName).toLocaleLowerCase("en-US")}`;
}

export function parseTeacherCsv(
  content: Buffer,
  existingTeacherKeys: ReadonlySet<string> = new Set(),
  filename = "teachers.csv",
): TeacherCsvPreview {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    throw new TeacherCsvValidationError("CSV file must use valid UTF-8 encoding");
  }
  if (!text.trim()) throw new TeacherCsvValidationError("CSV file is empty");
  if (text.includes("\u0000")) {
    throw new TeacherCsvValidationError("CSV file contains invalid characters");
  }

  const normalizedText = text.replace(/\r\n?/g, "\n");
  let parsedRecords: Array<{ record: string[]; info: InfoRecord }>;
  try {
    parsedRecords = parse(normalizedText, {
      bom: true,
      columns: false,
      cast: false,
      info: true,
      max_record_size: MAX_RECORD_SIZE,
      relax_column_count: false,
      skip_empty_lines: true,
    }) as unknown as Array<{ record: string[]; info: InfoRecord }>;
  } catch {
    throw new TeacherCsvValidationError(
      "Could not parse CSV file. Ensure it is a valid comma-separated file with consistent columns.",
    );
  }

  const nonEmpty = parsedRecords.filter(({ record }) =>
    record.some((cell) => cell.trim().length > 0),
  );
  if (nonEmpty.length === 0) {
    throw new TeacherCsvValidationError("CSV file is empty");
  }

  const headerEntry = nonEmpty[0]!;
  const headerKeys = headerEntry.record.map(normalizeHeader);
  const nameIndex = headerKeys.findIndex((h) => COLUMN_ALIASES.name.includes(h));
  const deptIndex = headerKeys.findIndex((h) => COLUMN_ALIASES.department.includes(h));

  if (nameIndex === -1 || deptIndex === -1) {
    throw new TeacherCsvValidationError(
      "CSV header must include Name and Department columns.",
    );
  }

  const rows: TeacherPreviewRow[] = [];
  const normalizedRecords: TeacherRecordInput[] = [];
  const seenKeys = new Set<string>();
  let validRows = 0;
  let invalidRows = 0;
  let duplicateRows = 0;

  for (let i = 1; i < nonEmpty.length; i += 1) {
    const entry = nonEmpty[i]!;
    const rowNumber = entry.info.lines;
    const rawName = entry.record[nameIndex] ?? "";
    const rawDept = entry.record[deptIndex] ?? "";
    const name = collapseSpaces(rawName);
    const departmentName = collapseSpaces(rawDept);
    const errors: string[] = [];
    let duplicate = false;

    if (!name) {
      errors.push("Name is required");
    } else if (name.length > 255) {
      errors.push("Name must be 255 characters or fewer");
    } else if (isControlCharacter(name)) {
      errors.push("Name contains invalid characters");
    }

    if (!departmentName) {
      errors.push("Department is required");
    } else if (departmentName.length > 255) {
      errors.push("Department must be 255 characters or fewer");
    } else if (isControlCharacter(departmentName)) {
      errors.push("Department contains invalid characters");
    }

    if (errors.length === 0) {
      const key = buildTeacherKey(name, departmentName);
      if (seenKeys.has(key)) {
        duplicate = true;
        errors.push("Duplicate row in this CSV file");
      } else if (existingTeacherKeys.has(key)) {
        duplicate = true;
        errors.push("Teacher already exists in Client Management");
      } else {
        seenKeys.add(key);
        normalizedRecords.push({ name, departmentName });
      }
    }

    const valid = errors.length === 0;
    if (valid) validRows += 1;
    else if (duplicate) duplicateRows += 1;
    else invalidRows += 1;

    rows.push({
      rowNumber,
      name: name || rawName.trim(),
      departmentName: departmentName || rawDept.trim(),
      valid,
      duplicate,
      errors,
    });
  }

  return {
    filename: filename.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 255) || "teachers.csv",
    totalRows: rows.length,
    validRows,
    invalidRows,
    duplicateRows,
    rows,
    normalizedRecords,
  };
}
