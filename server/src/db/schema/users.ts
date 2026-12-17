import {
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { majors } from "./majors.js";

export const userRole = pgEnum("user_role", [
  "STUDENT",
  "ADMIN",
  "SUPER_ADMIN",
]);
export const userStatus = pgEnum("user_status", ["ACTIVE", "SUSPENDED"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    majorId: uuid("major_id")
      .notNull()
      .references(() => majors.id, { onDelete: "restrict" }),
    rollNumber: varchar("roll_number", { length: 100 }).notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    role: userRole("role").notNull().default("STUDENT"),
    status: userStatus("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique("users_roll_number_unique").on(table.rollNumber)],
);
