CREATE TABLE IF NOT EXISTS shop_registrations (
 shop_id TEXT PRIMARY KEY NOT NULL REFERENCES shops(id),
 owner_email TEXT NOT NULL UNIQUE,
 shop_name TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS checkout_requests (
 shop_id TEXT NOT NULL REFERENCES shops(id),
 request_id TEXT NOT NULL,
 actor_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 bill_id TEXT NOT NULL,
 bill_json TEXT NOT NULL,
 created_at TEXT NOT NULL,
 PRIMARY KEY(shop_id,request_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS checkout_requests_shop_date_idx ON checkout_requests(shop_id,created_at);
