CREATE TABLE IF NOT EXISTS shops (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL UNIQUE,
 data TEXT,
 revision INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS shop_staff (
 id TEXT PRIMARY KEY NOT NULL,
 shop_id TEXT NOT NULL REFERENCES shops(id),
 email TEXT NOT NULL,
 user_id TEXT,
 name TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,
 UNIQUE(shop_id,email)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS shop_staff_email_idx ON shop_staff(email);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS shop_audit (
 id TEXT PRIMARY KEY NOT NULL,
 shop_id TEXT NOT NULL REFERENCES shops(id),
 actor_id TEXT NOT NULL,
 actor_name TEXT NOT NULL,
 action TEXT NOT NULL,
 detail TEXT NOT NULL,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS shop_audit_shop_idx ON shop_audit(shop_id,created_at);
