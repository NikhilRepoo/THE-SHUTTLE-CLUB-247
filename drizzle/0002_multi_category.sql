ALTER TABLE registrations ADD COLUMN gender TEXT CHECK(gender IN ('male','female'));
--> statement-breakpoint
ALTER TABLE registrations ADD COLUMN total_paise INTEGER;
--> statement-breakpoint
ALTER TABLE registrations ADD COLUMN payment_ref TEXT;
--> statement-breakpoint
ALTER TABLE registrations ADD COLUMN paid_at TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX registrations_payment_ref ON registrations(payment_ref);
--> statement-breakpoint
CREATE TABLE category_entries (
 registration_id TEXT NOT NULL REFERENCES registrations(id),
 category TEXT NOT NULL,
 fee_paise INTEGER NOT NULL DEFAULT 24900 CHECK(fee_paise=24900),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','confirmed','waitlisted','withdrawn')),
 queued_at TEXT,
 withdrawn_at TEXT,
 refund_paise INTEGER NOT NULL DEFAULT 0 CHECK(refund_paise IN (0,24900)),
 refund_status TEXT NOT NULL DEFAULT 'none' CHECK(refund_status IN ('none','pending','processed')),
 PRIMARY KEY(registration_id,category)
);
--> statement-breakpoint
CREATE INDEX category_queue ON category_entries(category,state,queued_at,registration_id);
--> statement-breakpoint
CREATE TABLE registration_events (
 id TEXT PRIMARY KEY,
 registration_id TEXT NOT NULL REFERENCES registrations(id),
 kind TEXT NOT NULL,
 category TEXT,
 state TEXT,
 refund_paise INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TRIGGER category_withdrawal AFTER UPDATE OF state ON category_entries
WHEN NEW.state='withdrawn' AND OLD.state<>'withdrawn'
BEGIN
 INSERT INTO registration_events(id,registration_id,kind,category,state,refund_paise)
 VALUES(lower(hex(randomblob(16))),NEW.registration_id,'withdrawn',NEW.category,NEW.state,NEW.refund_paise);
 UPDATE category_entries SET state='confirmed'
 WHERE category=NEW.category AND registration_id=(
   SELECT registration_id FROM category_entries
   WHERE category=NEW.category AND state='waitlisted'
   ORDER BY queued_at,registration_id LIMIT 1
 ) AND OLD.state='confirmed' AND NEW.withdrawn_at<'2026-12-31T18:30:00.000Z';
END;
--> statement-breakpoint
CREATE TRIGGER category_promotion AFTER UPDATE OF state ON category_entries
WHEN OLD.state='waitlisted' AND NEW.state='confirmed'
BEGIN
 INSERT INTO registration_events(id,registration_id,kind,category,state)
 VALUES(lower(hex(randomblob(16))),NEW.registration_id,'promoted',NEW.category,NEW.state);
END;
