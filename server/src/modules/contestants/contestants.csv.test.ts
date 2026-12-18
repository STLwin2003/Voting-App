import { describe, expect, it } from "vitest";
import {
  ContestantCsvValidationError,
  finalizeContestantPreview,
  parseContestantCsv,
} from "./contestants.csv.js";

const majors = [
  { id: "0dcf6b04-f963-4f52-91b1-85c4653b472d", name: "Computer Science", code: "CS" },
  { id: "4cb3957a-f8ee-4dd9-ae82-9f982cf6cd8d", name: "Biology", code: "BIO" },
];

function csv(value: string): Buffer {
  return Buffer.from(value, "utf8");
}

describe("contestant CSV parser", () => {
  it("parses normalized headers and preserves Bib Numbers as strings", () => {
    const parsed = parseContestantCsv(
      csv(" BIB_NUMBER , Name , MAJOR , Category\n0012,Ada Lovelace,cs,queen\n"),
      majors,
    );
    const preview = finalizeContestantPreview(parsed, new Set());

    expect(preview).toMatchObject({ totalRows: 1, validRows: 1, invalidRows: 0 });
    expect(preview.normalizedRecords).toEqual([
      {
        bibNumber: "0012",
        name: "Ada Lovelace",
        majorId: majors[0]!.id,
        category: "QUEEN",
      },
    ]);
  });

  it("rejects malformed, empty, and invalidly encoded CSV files", () => {
    expect(() => parseContestantCsv(csv(""), majors)).toThrow("CSV file is empty");
    expect(() => parseContestantCsv(csv("bib_number,name,major,category\n\"001,Ada,CS,KING"), majors))
      .toThrow("CSV structure is malformed");
    expect(() => parseContestantCsv(Buffer.from([0xff, 0xfe, 0xfd]), majors))
      .toThrow("valid UTF-8");
  });

  it("rejects headers missing required columns and duplicate normalized headers", () => {
    expect(() => parseContestantCsv(csv("bib_number,name,major\n1,Ada,CS"), majors))
      .toThrow("missing required columns: category");
    expect(() => parseContestantCsv(csv("bib_number,BIB_NUMBER,name,major,category\n1,2,Ada,CS,KING"), majors))
      .toThrow("duplicate column headers");
  });

  it("returns row-specific invalid category and inactive/unknown major errors", () => {
    const parsed = parseContestantCsv(
      csv("bib_number,name,major,category\n1,Ada,Inactive Major,prince\n2,Grace,Unknown,QUEEN"),
      majors,
    );
    const preview = finalizeContestantPreview(parsed, new Set());

    expect(preview.invalidRows).toBe(2);
    expect(preview.rows[0]?.errors).toEqual([
      "Major must match an active major name or code",
      "Category must be KING or QUEEN",
    ]);
    expect(preview.rows[1]?.errors).toEqual([
      "Major must match an active major name or code",
    ]);
  });

  it("reports a row with a mismatched field count without discarding other rows", () => {
    const parsed = parseContestantCsv(
      csv("bib_number,name,major,category\n1,Ada,CS,KING\n2,Grace,CS\n3,Lin,CS,QUEEN,extra"),
      majors,
    );
    const preview = finalizeContestantPreview(parsed, new Set());

    expect(preview.totalRows).toBe(3);
    expect(preview.validRows).toBe(1);
    expect(preview.rows[0]?.valid).toBe(true);
    expect(preview.rows[1]?.errors).toContain("Row has a different number of fields than the header");
    expect(preview.rows[2]?.errors).toContain("Row has a different number of fields than the header");
  });

  it("marks every repeated in-file Bib Number row as a duplicate", () => {
    const parsed = parseContestantCsv(
      csv("bib_number,name,major,category\n01,Ada,CS,KING\n01,Grace,BIO,QUEEN"),
      majors,
    );
    const preview = finalizeContestantPreview(parsed, new Set());

    expect(preview.duplicateRows).toBe(2);
    expect(preview.validRows).toBe(0);
    expect(preview.rows.every((row) => row.duplicate && row.errors.length > 0)).toBe(true);
  });

  it("reports physical lines after quoted multiline fields and blank lines", () => {
    const parsed = parseContestantCsv(
      csv(
        "bib_number,name,major,category\n\n001,\"Ada, The Countess\nLovelace\",CS,KING\n001,Grace,BIO,QUEEN\n003,Lin,Unknown,PRINCE",
      ),
      majors,
    );
    const preview = finalizeContestantPreview(parsed, new Set());

    expect(preview.rows.map((row) => row.rowNumber)).toEqual([2, 3, 5, 6]);
    expect(preview.rows[0]?.errors).toContain("Row has a different number of fields than the header");
    expect(preview.rows[2]?.errors).toContain(
      "Bib Number is duplicated in this CSV on row 3",
    );
    expect(preview.rows[3]?.errors).toContain("Major must match an active major name or code");
    expect(preview.rows[3]?.errors).toContain("Category must be KING or QUEEN");
  });

  it("marks Bib Numbers already stored in the database as duplicates", () => {
    const parsed = parseContestantCsv(csv("bib_number,name,major,category\n0001,Ada,CS,KING"), majors);
    const preview = finalizeContestantPreview(parsed, new Set(["0001"]));

    expect(preview.duplicateRows).toBe(1);
    expect(preview.rows[0]?.errors).toContain("Bib Number already exists");
    expect(preview.normalizedRecords).toHaveLength(0);
  });

  it("uses a specific validation error type for file structure failures", () => {
    try {
      parseContestantCsv(csv("bib_number,name,major,category"), majors);
      throw new Error("Expected the CSV parser to reject the input");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ContestantCsvValidationError);
    }
  });
});
