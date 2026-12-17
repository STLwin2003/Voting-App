import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import { getDatabase } from "../../db/index.js";
import { majors } from "../../db/schema/index.js";
import type { MajorInput, MajorListQuery } from "./majors.schemas.js";

export interface MajorRecord {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MajorListResult {
  majors: MajorRecord[];
  total: number;
}

export interface MajorManagementRepository {
  list(query: MajorListQuery): Promise<MajorListResult>;
  create(input: MajorInput): Promise<MajorRecord>;
  update(id: string, input: MajorInput): Promise<MajorRecord | null>;
  setActive(id: string, isActive: boolean): Promise<MajorRecord | null>;
}

function filtersFor(query: MajorListQuery) {
  const filters = [];
  if (query.status === "active") filters.push(eq(majors.isActive, true));
  if (query.status === "inactive") filters.push(eq(majors.isActive, false));
  if (query.search) {
    const escapedSearch = query.search.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escapedSearch}%`;
    const searchFilter = or(ilike(majors.name, pattern), ilike(majors.code, pattern));
    if (searchFilter) filters.push(searchFilter);
  }
  return filters;
}

export const majorManagementRepository: MajorManagementRepository = {
  async list(query) {
    const filters = filtersFor(query);
    const where = filters.length > 0 ? and(...filters) : undefined;
    const database = getDatabase();
    const [rows, [countRow]] = await Promise.all([
      where
        ? database
            .select()
            .from(majors)
            .where(where)
            .orderBy(asc(majors.name), asc(majors.code))
            .limit(query.page_size)
            .offset((query.page - 1) * query.page_size)
        : database
            .select()
            .from(majors)
            .orderBy(asc(majors.name), asc(majors.code))
            .limit(query.page_size)
            .offset((query.page - 1) * query.page_size),
      where
        ? database
            .select({ total: sql<number>`count(*)::int` })
            .from(majors)
            .where(where)
        : database.select({ total: sql<number>`count(*)::int` }).from(majors),
    ]);

    return { majors: rows, total: countRow?.total ?? 0 };
  },

  async create(input) {
    const [major] = await getDatabase()
      .insert(majors)
      .values({ name: input.name, code: input.code })
      .returning();
    if (!major) throw new Error("Major insert returned no row");
    return major;
  },

  async update(id, input) {
    const [major] = await getDatabase()
      .update(majors)
      .set({ name: input.name, code: input.code, updatedAt: new Date() })
      .where(eq(majors.id, id))
      .returning();
    return major ?? null;
  },

  async setActive(id, isActive) {
    const [major] = await getDatabase()
      .update(majors)
      .set({ isActive, updatedAt: new Date() })
      .where(eq(majors.id, id))
      .returning();
    return major ?? null;
  },
};
