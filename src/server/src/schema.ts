import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  cityName: text("city_name").notNull(),
  cityAdmin: text("city_admin").notNull(),
  latitude: real("latitude").notNull(),
  longitude: real("longitude").notNull(),
  timezone: text("timezone").notNull(),
  baseCurrency: text("base_currency").notNull(),
  watched: text("watched").notNull(),
});

export const snapshots = sqliteTable("snapshots", {
  key: text("key").primaryKey(),
  payload: text("payload").notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
  error: text("error"),
});

export const parcels = sqliteTable("parcels", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  carrier: text("carrier").notNull(),
  trackingNo: text("tracking_no").notNull(),
  status: text("status", {
    enum: ["pending", "transit", "delivering", "pickup", "signed"],
  }).notNull(),
  expectedDate: text("expected_date"),
  pickup: text("pickup").notNull(),
  note: text("note").notNull(),
  signedAt: text("signed_at"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const stamps = sqliteTable("stamps", {
  date: text("date").primaryKey(),
  note: text("note").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
