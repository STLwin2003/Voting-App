import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { adminLoginSchema } from "../controllers/auth.controller.js";
import { createUserSchema, patchUserSchema } from "../controllers/user.controller.js";
import {
  ContestantCsvValidationError,
  extractMajorFromRollNumber,
  parseMajorEventCsv,
} from "../utils/contestants.csv.js";
import {
  assertCanActivateMode,
  assertCanManageUser,
  assertValidTieOverride,
  assertVoterEligibleForSession,
  extractYearFromRollNumber,
  generateOtpCode,
  hasAdminWriteAccess,
  isVoterRole,
  normalizeAdminName,
  normalizeEmail,
  normalizeOptionalText,
  normalizeRollNumber,
  rankCandidates,
  sha256Hex,
  validateBallotSelection,
} from "./election-rules.service.js";
import {
  buildWholeMajorSnapshotsFromMap,
  deleteMajorImportBatch,
  getMajorImportBatchById,
  storeMajorImportBatch,
  takeMajorImportBatch,
} from "./election.service.js";

describe("MongoDB unified election rules", () => {
  it("normalizes email/roll/adminName and creates 6-digit OTPs + SHA-256 hashes", () => {
    expect(normalizeEmail("  Test@Gmail.COM ")).toBe("test@gmail.com");
    expect(normalizeAdminName("  Dr.   Aye Thida ")).toBe("dr. aye thida");
    expect(normalizeRollNumber(" v.it-3 ")).toBe("V.IT-3");
    expect(extractYearFromRollNumber("IV.CEIT-1")).toBe("IV");
    expect(extractYearFromRollNumber(" v.it-3 ")).toBe("V");
    expect(extractYearFromRollNumber("2026-001")).toBeNull();
    expect(extractYearFromRollNumber(null)).toBeNull();
    const otp = generateOtpCode();
    expect(otp).toMatch(/^\d{6}$/);
    expect(sha256Hex(otp)).toHaveLength(64);
  });

  it("validates admin name + password + rememberMe login schema", () => {
    expect(
      adminLoginSchema.safeParse({
        name: "Dr. Aye Thida",
        password: "strong-password-123",
        rememberMe: true,
      }).success,
    ).toBe(true);
    expect(
      adminLoginSchema.safeParse({
        name: "Dr. Aye Thida",
        password: "secret",
      }).success,
    ).toBe(true);
    expect(
      adminLoginSchema.safeParse({
        name: "   ",
        password: "secret",
      }).success,
    ).toBe(false);
    expect(
      adminLoginSchema.safeParse({
        email: "admin@university.edu",
        password: "secret",
      }).success,
    ).toBe(false);
  });

  it("enforces mutual exclusion and system lock", () => {
    expect(() =>
      assertCanActivateMode({
        votingSystemLocked: true,
        activeMode: null,
        activeSessionId: null,
        activeSessionName: null,
        targetMode: "WHOLE",
        targetSessionId: "s1",
      }),
    ).toThrow(/locked/i);

    expect(() =>
      assertCanActivateMode({
        votingSystemLocked: false,
        activeMode: "BY_MAJOR",
        activeSessionId: "s1",
        activeSessionName: "Major Session",
        targetMode: "WHOLE",
        targetSessionId: "s2",
      }),
    ).toThrow(/BY_MAJOR mode is currently active/);

    expect(() =>
      assertCanActivateMode({
        votingSystemLocked: false,
        activeMode: "WHOLE",
        activeSessionId: "s1",
        activeSessionName: "Whole Session",
        targetMode: "WHOLE",
        targetSessionId: "s1",
      }),
    ).not.toThrow();
  });

  it("enforces BY_MAJOR own-major eligibility and 1 King + 1 Queen", () => {
    const candidates = [
      { contestantId: "k1", majorId: "m1", majorName: "CEIT", category: "KING" as const, bibNumber: "12", name: "Htet Aung" },
      { contestantId: "q1", majorId: "m1", majorName: "CEIT", category: "QUEEN" as const, bibNumber: "19", name: "Hsu Myat" },
      { contestantId: "q2", majorId: "m2", majorName: "EC", category: "QUEEN" as const, bibNumber: "07", name: "May Thu" },
    ];
    expect(
      validateBallotSelection({
        mode: "BY_MAJOR",
        voterMajorId: "m1",
        kingContestantId: "k1",
        queenContestantId: "q1",
        candidates,
      }).scopeMajorId,
    ).toBe("m1");

    expect(() =>
      validateBallotSelection({
        mode: "BY_MAJOR",
        voterMajorId: "m1",
        kingContestantId: "k1",
        queenContestantId: "q2",
        candidates,
      }),
    ).toThrow(/own major/i);

    expect(
      validateBallotSelection({
        mode: "WHOLE",
        voterMajorId: "m1",
        kingContestantId: "k1",
        queenContestantId: "q2",
        candidates,
      }).scopeMajorId,
    ).toBeNull();
  });

  it("allows either one Boy or one Girl candidate on a single-title BY_MAJOR ballot", () => {
    const candidates = [
      { contestantId: "k1", majorId: "m1", majorName: "CEIT", category: "KING" as const, bibNumber: "1", name: "Htet Aung" },
      { contestantId: "q1", majorId: "m1", majorName: "CEIT", category: "QUEEN" as const, bibNumber: "1", name: "Hsu Myat" },
      { contestantId: "q2", majorId: "m2", majorName: "EC", category: "QUEEN" as const, bibNumber: "2", name: "May Thu" },
    ];

    expect(
      validateBallotSelection({
        mode: "BY_MAJOR",
        voterMajorId: "m1",
        singleTitle: true,
        kingContestantId: "k1",
        candidates,
      }),
    ).toEqual({
      king: candidates[0],
      queen: null,
      scopeMajorId: "m1",
    });

    expect(
      validateBallotSelection({
        mode: "BY_MAJOR",
        voterMajorId: "m1",
        singleTitle: true,
        queenContestantId: "q1",
        candidates,
      }),
    ).toEqual({
      king: null,
      queen: candidates[1],
      scopeMajorId: "m1",
    });

    expect(() =>
      validateBallotSelection({
        mode: "BY_MAJOR",
        voterMajorId: "m1",
        singleTitle: true,
        candidates,
      }),
    ).toThrow(/select one candidate/i);

    expect(() =>
      validateBallotSelection({
        mode: "BY_MAJOR",
        voterMajorId: "m1",
        singleTitle: true,
        kingContestantId: "k1",
        queenContestantId: "q1",
        candidates,
      }),
    ).toThrow(/only one candidate/i);

    expect(() =>
      validateBallotSelection({
        mode: "BY_MAJOR",
        voterMajorId: "m1",
        singleTitle: true,
        queenContestantId: "q2",
        candidates,
      }),
    ).toThrow(/own major/i);

    expect(() =>
      validateBallotSelection({
        mode: "BY_MAJOR",
        voterMajorId: "m1",
        singleTitle: true,
        kingContestantId: "q1",
        candidates,
      }),
    ).toThrow(/not eligible/i);
  });

  it("applies competition ranking and SUPER_ADMIN tie override rules", () => {
    const ranked = rankCandidates([
      { contestantId: "a", bibNumber: "01", voteCount: 10 },
      { contestantId: "b", bibNumber: "02", voteCount: 10 },
      { contestantId: "c", bibNumber: "03", voteCount: 4 },
      { contestantId: "d", bibNumber: "04", voteCount: 0 },
    ]);
    expect(ranked.status).toBe("TIED");
    expect(ranked.ranked.map((r) => r.rank)).toEqual([1, 1, 3, null]);

    // Handles empty input, all-zero votes, and large candidate pools in O(n log n)
    expect(rankCandidates([])).toEqual({ status: "NO_VOTES", tiedLeaderIds: [], ranked: [] });
    const zeroVotes = rankCandidates([
      { contestantId: "z1", bibNumber: "01", voteCount: 0 },
      { contestantId: "z2", bibNumber: "02", voteCount: 0 },
    ]);
    expect(zeroVotes.status).toBe("NO_VOTES");
    expect(zeroVotes.tiedLeaderIds).toEqual([]);
    expect(zeroVotes.ranked.every((r) => r.rank === null && !r.isTopTied)).toBe(true);

    const largeItems = Array.from({ length: 5_000 }, (_, i) => ({
      contestantId: `c${i}`,
      bibNumber: String(i + 1).padStart(4, "0"),
      voteCount: i % 100,
    }));
    const largeRanked = rankCandidates(largeItems);
    expect(largeRanked.status).toBe("TIED");
    expect(largeRanked.ranked[0]?.rank).toBe(1);
    expect(largeRanked.tiedLeaderIds).toHaveLength(50);

    expect(() =>
      assertValidTieOverride({
        actorRole: "ADMIN",
        scopeStatus: "TIED",
        selectedContestantId: "a",
        tiedLeaderIds: ["a", "b"],
        reason: "Committee approved resolution",
      }),
    ).toThrow(/Super Admin/);

    expect(
      assertValidTieOverride({
        actorRole: "SUPER_ADMIN",
        scopeStatus: "TIED",
        selectedContestantId: "a",
        tiedLeaderIds: ["a", "b"],
        reason: "  Committee resolution #42  ",
      }),
    ).toBe("Committee resolution #42");
  });

  it("enforces role-based voter eligibility for STUDENT and STAFF", () => {
    expect(isVoterRole("STUDENT")).toBe(true);
    expect(isVoterRole("STAFF")).toBe(true);
    expect(isVoterRole("ADMIN")).toBe(false);
    expect(isVoterRole("SUPER_ADMIN")).toBe(false);

    expect(() => assertVoterEligibleForSession("STUDENT", "BY_MAJOR")).not.toThrow();
    expect(() => assertVoterEligibleForSession("STUDENT", "WHOLE")).not.toThrow();
    expect(() => assertVoterEligibleForSession("STAFF", "WHOLE")).not.toThrow();
    expect(() => assertVoterEligibleForSession("STAFF", "BY_MAJOR")).toThrow(/WHOLE mode only/);
    expect(() =>
      assertVoterEligibleForSession("STAFF", "BY_MAJOR", {
        staffDepartment: "Computer Engineering and Information Technology",
        eventStaffDepartment: "computer engineering and information technology",
      }),
    ).not.toThrow();
    expect(() =>
      assertVoterEligibleForSession("STAFF", "BY_MAJOR", {
        staffDepartment: "Civil Engineering",
        eventStaffDepartment: "Computer Engineering and Information Technology",
      }),
    ).toThrow(/selected department/i);
    expect(() => assertVoterEligibleForSession("ADMIN", "WHOLE")).toThrow(/student and staff/i);
  });

  it("enforces user-management permissions across ADMIN (READ / READ_WRITE) and SUPER_ADMIN", () => {
    expect(hasAdminWriteAccess("SUPER_ADMIN", null)).toBe(true);
    expect(hasAdminWriteAccess("ADMIN", "READ_WRITE")).toBe(true);
    expect(hasAdminWriteAccess("ADMIN", "READ")).toBe(false);
    expect(hasAdminWriteAccess("ADMIN", null)).toBe(false);
    expect(hasAdminWriteAccess("STUDENT", null)).toBe(false);
    expect(hasAdminWriteAccess("STAFF", null)).toBe(false);

    expect(() =>
      assertCanManageUser({ actorRole: "ADMIN", actorId: "a0", actorAdminPermission: "READ", targetRole: "STAFF", action: "create" }),
    ).toThrow(/Read-only admin/i);
    expect(() =>
      assertCanManageUser({ actorRole: "ADMIN", actorId: "a1", actorAdminPermission: "READ_WRITE", targetRole: "STAFF", action: "create" }),
    ).not.toThrow();
    expect(() =>
      assertCanManageUser({ actorRole: "ADMIN", actorId: "a1", actorAdminPermission: "READ_WRITE", targetRole: "STAFF", targetId: "s1", action: "update" }),
    ).not.toThrow();
    expect(() =>
      assertCanManageUser({ actorRole: "ADMIN", actorId: "a1", actorAdminPermission: "READ_WRITE", targetRole: "STAFF", targetId: "s1", nextRole: "ADMIN", action: "update" }),
    ).toThrow(/non-staff/i);
    expect(() =>
      assertCanManageUser({ actorRole: "ADMIN", actorId: "a1", actorAdminPermission: "READ_WRITE", targetRole: "STUDENT", action: "create" }),
    ).toThrow(/staff accounts/i);
    expect(() =>
      assertCanManageUser({ actorRole: "ADMIN", actorId: "a1", actorAdminPermission: "READ_WRITE", targetRole: "ADMIN", action: "create" }),
    ).toThrow(/staff accounts/i);

    expect(() =>
      assertCanManageUser({ actorRole: "SUPER_ADMIN", actorId: "sa1", targetRole: "ADMIN", action: "create" }),
    ).not.toThrow();
    expect(() =>
      assertCanManageUser({ actorRole: "SUPER_ADMIN", actorId: "sa1", targetRole: "SUPER_ADMIN", targetId: "sa2", action: "update" }),
    ).toThrow(/another Super Admin/i);
    expect(() =>
      assertCanManageUser({ actorRole: "SUPER_ADMIN", actorId: "sa1", targetRole: "SUPER_ADMIN", targetId: "sa1", action: "update" }),
    ).not.toThrow();
    expect(() =>
      assertCanManageUser({ actorRole: "SUPER_ADMIN", actorId: "sa1", targetRole: "SUPER_ADMIN", targetId: "sa1", action: "delete" }),
    ).toThrow(/cannot be deleted/i);
  });

  it("validates role-specific account creation and patch schemas", () => {
    expect(normalizeOptionalText("   ")).toBeNull();
    expect(normalizeOptionalText("  Lecturer  ")).toBe("Lecturer");

    expect(
      createUserSchema.safeParse({
        role: "STUDENT",
        name: "Kyaw Zin Htet",
        email: "kyaw@university.edu",
        rollNumber: "V.IT-3",
        majorId: null,
        password: "strong-password-123",
      }).success,
    ).toBe(true);

    expect(
      createUserSchema.safeParse({
        role: "STUDENT",
        name: "Kyaw Zin Htet",
        email: "kyaw@university.edu",
        password: "strong-password-123",
      }).success,
    ).toBe(false);

    expect(
      createUserSchema.safeParse({
        role: "STAFF",
        name: "Daw Aye Aye",
        departmentName: "CEIT",
        password: "strong-password-123",
        status: "PENDING",
      }).success,
    ).toBe(true);

    expect(
      createUserSchema.safeParse({
        role: "STAFF",
        name: "Dr. Aye Aye",
        email: "aye@university.edu",
        departmentName: "Computer Engineering",
        position: "Lecturer",
        password: "strong-password-123",
      }).success,
    ).toBe(true);

    expect(
      createUserSchema.safeParse({
        role: "STAFF",
        name: "Dr. Aye Aye",
        departmentName: "Computer Engineering",
      }).success,
    ).toBe(true);

    expect(
      createUserSchema.safeParse({
        role: "STAFF",
        name: "Dr. Aye Aye",
        departmentName: "Computer Engineering",
        password: "12345",
      }).success,
    ).toBe(false);

    expect(
      createUserSchema.safeParse({
        role: "STAFF",
        name: "Dr. Aye Aye",
        password: "strong-password-123",
      }).success,
    ).toBe(false);

    expect(
      createUserSchema.safeParse({
        role: "STUDENT",
        name: "Short Password Student",
        email: "short@university.edu",
        rollNumber: "IV.CEIT-1",
        majorId: null,
        password: "123456",
      }).success,
    ).toBe(true);

    expect(
      createUserSchema.safeParse({
        role: "STUDENT",
        name: "Too Short Password Student",
        email: "tooshort@university.edu",
        rollNumber: "IV.CEIT-2",
        majorId: null,
        password: "12345",
      }).success,
    ).toBe(false);

    expect(
      createUserSchema.safeParse({
        role: "ADMIN",
        name: "U Thura Aung",
        adminPermission: "READ",
        password: "strong-password-123",
      }).success,
    ).toBe(true);

    expect(
      createUserSchema.safeParse({
        role: "ADMIN",
        name: "Election Admin",
        email: "admin@university.edu",
        adminPermission: "READ_WRITE",
        password: "strong-password-123",
      }).success,
    ).toBe(true);

    expect(
      createUserSchema.safeParse({
        role: "ADMIN",
        name: "Election Admin",
        email: "admin@university.edu",
        password: "strong-password-123",
      }).success,
    ).toBe(false);

    expect(
      createUserSchema.safeParse({
        role: "ADMIN",
        name: "Election Admin",
        email: "admin@university.edu",
        rollNumber: "ADMIN-01",
        password: "strong-password-123",
      }).success,
    ).toBe(false);

    expect(
      createUserSchema.safeParse({
        role: "SUPER_ADMIN",
        name: "Chief Admin",
        password: "strong-password-123",
      }).success,
    ).toBe(true);

    expect(
      patchUserSchema.safeParse({
        departmentName: "Physics",
        position: "Professor",
        status: "PENDING",
        email: null,
      }).success,
    ).toBe(true);
  });

  it("parses Major King & Queen 3-column CSV (Serial No., Roll No., Name)", () => {
    const majors = [
      { id: "m-it", name: "Information Technology", code: "IT" },
      { id: "m-ec", name: "Electronic Engineering", code: "EC" },
    ];

    expect(extractMajorFromRollNumber("V.IT-3", majors)?.code).toBe("IT");
    expect(extractMajorFromRollNumber("III.ec-12", majors)?.code).toBe("EC");
    expect(extractMajorFromRollNumber("2026-001", majors)).toBeNull();

    const csv = Buffer.from(
      [
        "Serial No.,Roll No.,Name",
        "1,V.IT-3,Htet Aung",
        "1,V.EC-7,Min Khant",
        "2,2026-002,Ko Ko",
      ].join("\n"),
      "utf-8",
    );

    const withoutFallback = parseMajorEventCsv(csv, majors, "KING");
    expect(withoutFallback.validRows).toBe(2);
    expect(withoutFallback.invalidRows).toBe(1);
    expect(withoutFallback.normalizedRecords[0]).toMatchObject({
      bibNumber: "1",
      rollNumber: "V.IT-3",
      majorCode: "IT",
      category: "KING",
    });
    expect(withoutFallback.normalizedRecords[1]).toMatchObject({
      bibNumber: "1",
      rollNumber: "V.EC-7",
      majorCode: "EC",
      category: "KING",
    });

    const withFallback = parseMajorEventCsv(csv, majors, "KING", "m-it");
    expect(withFallback.validRows).toBe(3);
    expect(withFallback.rows[2]?.majorSource).toBe("FALLBACK");

    const dupCsv = Buffer.from(
      ["Serial No.,Roll No.,Name", "1,V.IT-3,Htet Aung", "1,V.IT-4,Zaw Min"].join("\n"),
      "utf-8",
    );
    const dupPreview = parseMajorEventCsv(dupCsv, majors, "QUEEN");
    expect(dupPreview.validRows).toBe(0);
    expect(dupPreview.duplicateRows).toBe(2);

    const badHeader = Buffer.from(["Bib,Name", "1,Htet Aung"].join("\n"), "utf-8");
    expect(() => parseMajorEventCsv(badHeader, majors, "KING")).toThrow(
      ContestantCsvValidationError,
    );

    const inactiveMajors = [{ id: "m-mech", name: "Mechanical Engineering", code: "MECH" }];
    const withInactiveRoll = Buffer.from(
      ["Serial No.,Roll No.,Name", "1,V.MECH-5,Aung Aung", "2,2026-009,Ko Ko"].join("\n"),
      "utf-8",
    );
    const inactivePreview = parseMajorEventCsv(
      withInactiveRoll,
      majors,
      "KING",
      "m-it",
      inactiveMajors,
    );
    expect(inactivePreview.validRows).toBe(1);
    expect(inactivePreview.invalidRows).toBe(1);
    expect(inactivePreview.rows[0]?.valid).toBe(false);
    expect(inactivePreview.rows[0]?.majorSource).toBe("MISSING");
    expect(inactivePreview.rows[0]?.errors[0]).toMatch(/inactive major MECH/i);
    expect(inactivePreview.rows[1]?.valid).toBe(true);
    expect(inactivePreview.rows[1]?.majorSource).toBe("FALLBACK");
  });

  it("rejects empty batchId and 0-row batches in major import helpers", () => {
    expect(() => getMajorImportBatchById("", "actor-1")).toThrow(/missing/i);
    expect(() => takeMajorImportBatch("", "actor-1", "KING")).toThrow(/missing/i);

    const emptyBatchId = storeMajorImportBatch({
      actorId: "actor-1",
      category: "KING",
      rows: [],
    });
    try {
      expect(() => getMajorImportBatchById(emptyBatchId, "actor-1")).toThrow(/no valid rows/i);
      expect(() => takeMajorImportBatch(emptyBatchId, "actor-1", "KING")).toThrow(/no valid rows/i);
    } finally {
      deleteMajorImportBatch(emptyBatchId);
    }
  });

  it("validates The Whole event major entries with King and Queen per major", () => {
    const itId = new mongoose.Types.ObjectId();
    const ecId = new mongoose.Types.ObjectId();
    const majorMap = new Map([
      [itId.toString(), { _id: itId, code: "IT", name: "Information Technology", isActive: true }],
      [ecId.toString(), { _id: ecId, code: "EC", name: "Electronic Engineering", isActive: true }],
    ]);

    const snaps = buildWholeMajorSnapshotsFromMap(
      [
        {
          majorId: itId.toString(),
          king: { name: "Htet Aung", bibNumber: "#1" },
          queen: { name: "Hsu Myat", bibNumber: "#1" },
        },
        {
          majorId: ecId.toString(),
          king: { name: "Min Khant", bibNumber: "2" },
          queen: { name: "May Thu", bibNumber: "2" },
        },
      ],
      majorMap,
    );
    expect(snaps).toHaveLength(4);
    expect(snaps[0]).toMatchObject({ bibNumber: "1", category: "KING", majorCode: "IT", name: "Htet Aung" });
    expect(snaps[1]).toMatchObject({ bibNumber: "1", category: "QUEEN", majorCode: "IT", name: "Hsu Myat" });

    expect(() => buildWholeMajorSnapshotsFromMap([], majorMap)).toThrow(/at least one major/i);
    expect(() =>
      buildWholeMajorSnapshotsFromMap(
        [
          {
            majorId: itId.toString(),
            king: { name: "A", bibNumber: "1" },
            queen: { name: "B", bibNumber: "1" },
          },
          {
            majorId: itId.toString(),
            king: { name: "C", bibNumber: "2" },
            queen: { name: "D", bibNumber: "2" },
          },
        ],
        majorMap,
      ),
    ).toThrow(/more than once/i);
    const sharedBibSnaps = buildWholeMajorSnapshotsFromMap(
      [
        {
          majorId: itId.toString(),
          king: { name: "A", bibNumber: "12" },
          queen: { name: "B", bibNumber: "19" },
        },
        {
          majorId: ecId.toString(),
          king: { name: "C", bibNumber: "12" },
          queen: { name: "D", bibNumber: "19" },
        },
      ],
      majorMap,
    );
    expect(sharedBibSnaps).toHaveLength(4);
    expect(sharedBibSnaps.filter((s) => s.category === "KING").map((s) => s.bibNumber)).toEqual(["12", "12"]);
    expect(sharedBibSnaps.filter((s) => s.category === "QUEEN").map((s) => s.bibNumber)).toEqual(["19", "19"]);
  });
});
