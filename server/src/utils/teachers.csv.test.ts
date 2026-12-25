import { describe, expect, it } from "vitest";
import { buildTeacherKey, parseTeacherCsv, TeacherCsvValidationError } from "./teachers.csv.js";

describe("parseTeacherCsv", () => {
  it("parses valid Name and Department rows and detects intra-CSV and existing duplicates", () => {
    const csv = [
      "Name,Department",
      "Dr. Hnin Hnin Tun,Computer Engineering and Information Technology",
      "Dr. Htaik Htaik Wai,Computer Engineering and Information Technology",
      "Dr.  Hnin Hnin Tun,Computer Engineering and Information Technology",
      "Daw San Lae Lae Win,Computer Engineering and Information Technology",
      ",Computer Engineering and Information Technology",
      "U Aung Lin Htay,",
    ].join("\n");

    const existing = new Set([
      buildTeacherKey(
        "Daw San Lae Lae Win",
        "Computer Engineering and Information Technology",
      ),
    ]);

    const preview = parseTeacherCsv(Buffer.from(csv, "utf8"), existing, "ceit.csv");

    expect(preview.filename).toBe("ceit.csv");
    expect(preview.totalRows).toBe(6);
    expect(preview.validRows).toBe(2);
    expect(preview.duplicateRows).toBe(2);
    expect(preview.invalidRows).toBe(2);
    expect(preview.normalizedRecords).toEqual([
      {
        name: "Dr. Hnin Hnin Tun",
        departmentName: "Computer Engineering and Information Technology",
      },
      {
        name: "Dr. Htaik Htaik Wai",
        departmentName: "Computer Engineering and Information Technology",
      },
    ]);
  });

  it("supports BOM and header aliases while ignoring blank lines", () => {
    const csv = "\uFEFFTeacher Name,Department Name\r\nDr. Wint Sandar Win,CEIT\r\n\r\n";
    const preview = parseTeacherCsv(Buffer.from(csv, "utf8"));
    expect(preview.totalRows).toBe(1);
    expect(preview.validRows).toBe(1);
    expect(preview.normalizedRecords).toEqual([
      { name: "Dr. Wint Sandar Win", departmentName: "CEIT" },
    ]);
  });

  it("rejects CSV missing required Name or Department headers", () => {
    const csv = "Name,Email\nDr. Test,test@uni.edu";
    expect(() => parseTeacherCsv(Buffer.from(csv, "utf8"))).toThrow(TeacherCsvValidationError);
  });
});
