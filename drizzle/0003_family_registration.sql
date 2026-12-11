CREATE TABLE families (
 id TEXT PRIMARY KEY, guardian TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL,
 total INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 opened_at TEXT, method TEXT, claimed_utr TEXT, approved_utr TEXT UNIQUE, paid_at TEXT
);
--> statement-breakpoint
CREATE TABLE family_players (
 id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families(id),
 name TEXT NOT NULL, dob TEXT NOT NULL, gender TEXT NOT NULL, checked_in_at TEXT
);
--> statement-breakpoint
CREATE TABLE family_entries (
 player_id TEXT NOT NULL REFERENCES family_players(id), category TEXT NOT NULL,
 fee INTEGER NOT NULL CHECK(fee=399), state TEXT NOT NULL DEFAULT 'pending',
 PRIMARY KEY(player_id,category)
);
--> statement-breakpoint
CREATE INDEX family_category_state ON family_entries(category,state);
--> statement-breakpoint
CREATE INDEX family_player_family ON family_players(family_id);
--> statement-breakpoint
CREATE TABLE family_events (
 id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families(id),
 kind TEXT NOT NULL, category TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE family_login_attempts (
 bucket INTEGER PRIMARY KEY, attempts INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER family_waitlist_promotion AFTER UPDATE OF state ON family_entries
WHEN OLD.state='confirmed' AND NEW.state='withdrawn'
BEGIN
 UPDATE family_entries SET state='confirmed' WHERE category=NEW.category AND player_id=(
   SELECT e.player_id FROM family_entries e JOIN family_players p ON p.id=e.player_id
   JOIN families f ON f.id=p.family_id WHERE e.category=NEW.category AND e.state='waitlisted'
   ORDER BY f.paid_at,f.rowid,p.rowid LIMIT 1
 );
END;
--> statement-breakpoint
CREATE TRIGGER family_promotion_events AFTER UPDATE OF state ON family_entries
WHEN OLD.state='waitlisted' AND NEW.state='confirmed'
BEGIN
 INSERT OR IGNORE INTO family_events(id,family_id,kind,category)
 SELECT NEW.player_id||':promoted:'||NEW.category,family_id,'organizer_promoted',NEW.category FROM family_players WHERE id=NEW.player_id;
 INSERT OR IGNORE INTO family_events(id,family_id,kind,category)
 SELECT NEW.player_id||':parent_promoted:'||NEW.category,family_id,'parent_promoted',NEW.category FROM family_players WHERE id=NEW.player_id;
 INSERT OR IGNORE INTO family_events(id,family_id,kind)
 SELECT family_id||':calendar',family_id,'calendar_invite' FROM family_players WHERE id=NEW.player_id;
END;
