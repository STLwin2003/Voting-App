import {
  index,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { majors } from "./majors.js";

export const contestantCategory = pgEnum("contestant_category", ["KING", "QUEEN"]);

export const contestants = pgTable(
  "contestants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bibNumber: varchar("bib_number", { length: 100 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    majorId: uuid("major_id")
      .notNull()
      .references(() => majors.id, { onDelete: "restrict" }),
    category: contestantCategory("category").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("contestants_bib_number_unique").on(table.bibNumber),
    unique("contestants_id_major_category_unique").on(table.id, table.majorId, table.category),
    index("contestants_major_id_idx").on(table.majorId),
    index("contestants_category_idx").on(table.category),
  ],
);
