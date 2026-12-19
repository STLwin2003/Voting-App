import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getDatabase } from "../../db/index.js";
import { contestants, majors } from "../../db/schema/index.js";
import type { ContestantCategory, ImportMajor, NewContestant } from "./contestants.csv.js";

export interface ContestantListQuery {
  page: number;
  page_size: number;
  search: string;
  category: "all" | ContestantCategory;
}

export interface ContestantListRecord {
  id: string;
  bibNumber: string;
  name: string;
  majorId: string;
  majorName: string;
  category: ContestantCategory;
  createdAt: Date;
  updatedAt: Date;
}

export interface ContestantRepository {
  listActiveMajors(): Promise<ImportMajor[]>;
  findExistingBibNumbers(bibNumbers: string[]): Promise<string[]>;
  insertBatch(records: NewContestant[]): Promise<number>;
  list(query: ContestantListQuery): Promise<{
    contestants: ContestantListRecord[];
    total: number;
  }>;
}

export class InactiveMajorImportError extends Error {
  constructor() {
    super("One or more majors are no longer active. Create a new preview.");
    this.name = "InactiveMajorImportError";
  }
}

export class ExistingBibNumberImportError extends Error {
  constructor() {
    super("One or more Bib Numbers already exist. Create a new preview.");
    this.name = "ExistingBibNumberImportError";
  }
}

function filtersFor(query: ContestantListQuery) {
  const filters = [];
  if (query.category !== "all") {
    filters.push(eq(contestants.category, query.category));
  }
  if (query.search) {
    const escapedSearch = query.search.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escapedSearch}%`;
    const searchFilter = or(
      ilike(contestants.bibNumber, pattern),
      ilike(contestants.name, pattern),
      ilike(majors.name, pattern),
    );
    if (searchFilter) filters.push(searchFilter);
  }
  return filters;
}

export const contestantRepository: ContestantRepository = {
  async listActiveMajors() {
    return getDatabase()
      .select({ id: majors.id, name: majors.name, code: majors.code })
      .from(majors)
      .where(eq(majors.isActive, true));
  },

  async findExistingBibNumbers(bibNumbers) {
    if (bibNumbers.length === 0) return [];
    const rows = await getDatabase()
      .select({ bibNumber: contestants.bibNumber })
      .from(contestants)
      .where(inArray(contestants.bibNumber, bibNumbers));
    return rows.map((row) => row.bibNumber);
  },

  async insertBatch(records) {
    if (records.length === 0) return 0;
    return getDatabase().transaction(async (transaction) => {
      const majorIds = [...new Set(records.map((record) => record.majorId))];
      const activeMajors = await transaction
        .select({ id: majors.id })
        .from(majors)
        .where(and(inArray(majors.id, majorIds), eq(majors.isActive, true)))
        .orderBy(asc(majors.id))
        .for("share");
      if (activeMajors.length !== majorIds.length) {
        throw new InactiveMajorImportError();
      }

      const bibNumbers = records.map((record) => record.bibNumber);
      const existing = await transaction
        .select({ bibNumber: contestants.bibNumber })
        .from(contestants)
        .where(inArray(contestants.bibNumber, bibNumbers));
      if (existing.length > 0) throw new ExistingBibNumberImportError();

      const inserted = await transaction
        .insert(contestants)
        .values(records)
        .returning({ id: contestants.id });
      return inserted.length;
    });
  },

  async list(query) {
    const filters = filtersFor(query);
    const where = filters.length > 0 ? and(...filters) : undefined;
    const database = getDatabase();
    const [rows, [countRow]] = await Promise.all([
      where
        ? database
            .select({
              id: contestants.id,
              bibNumber: contestants.bibNumber,
              name: contestants.name,
              majorId: contestants.majorId,
              majorName: majors.name,
              category: contestants.category,
              createdAt: contestants.createdAt,
              updatedAt: contestants.updatedAt,
            })
            .from(contestants)
            .innerJoin(majors, eq(contestants.majorId, majors.id))
            .where(where)
            .orderBy(asc(contestants.bibNumber), asc(contestants.name))
            .limit(query.page_size)
            .offset((query.page - 1) * query.page_size)
        : database
            .select({
              id: contestants.id,
              bibNumber: contestants.bibNumber,
              name: contestants.name,
              majorId: contestants.majorId,
              majorName: majors.name,
              category: contestants.category,
              createdAt: contestants.createdAt,
              updatedAt: contestants.updatedAt,
            })
            .from(contestants)
            .innerJoin(majors, eq(contestants.majorId, majors.id))
            .orderBy(asc(contestants.bibNumber), asc(contestants.name))
            .limit(query.page_size)
            .offset((query.page - 1) * query.page_size),
      where
        ? database
            .select({ total: sql<number>`count(*)::int` })
            .from(contestants)
            .innerJoin(majors, eq(contestants.majorId, majors.id))
            .where(where)
        : database
            .select({ total: sql<number>`count(*)::int` })
            .from(contestants)
            .innerJoin(majors, eq(contestants.majorId, majors.id)),
    ]);
    return { contestants: rows, total: countRow?.total ?? 0 };
  },
};
