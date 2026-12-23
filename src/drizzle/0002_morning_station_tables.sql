DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE settings (
  id INTEGER PRIMARY KEY,
  city_name TEXT NOT NULL,
  city_admin TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  timezone TEXT NOT NULL,
  base_currency TEXT NOT NULL,
  watched TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE snapshots (
  key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  error TEXT
);
--> statement-breakpoint
CREATE TABLE parcels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  carrier TEXT NOT NULL,
  tracking_no TEXT NOT NULL,
  status TEXT NOT NULL,
  expected_date TEXT,
  pickup TEXT NOT NULL,
  note TEXT NOT NULL,
  signed_at TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE stamps (
  date TEXT PRIMARY KEY,
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
