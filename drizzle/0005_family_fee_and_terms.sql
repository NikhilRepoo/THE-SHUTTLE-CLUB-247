ALTER TABLE families ADD COLUMN confirmed_terms_at TEXT;
--> statement-breakpoint
DROP TRIGGER family_waitlist_promotion;
--> statement-breakpoint
DROP TRIGGER family_promotion_events;
--> statement-breakpoint
ALTER TABLE family_entries RENAME TO family_entries_previous;
--> statement-breakpoint
CREATE TABLE family_entries (
 player_id TEXT NOT NULL REFERENCES family_players(id), category TEXT NOT NULL,
 fee INTEGER NOT NULL CHECK(fee IN (349,399)), state TEXT NOT NULL DEFAULT 'pending',
 PRIMARY KEY(player_id,category)
);
--> statement-breakpoint
INSERT INTO family_entries (player_id,category,fee,state)
 SELECT player_id,category,fee,state FROM family_entries_previous;
--> statement-breakpoint
DROP TABLE family_entries_previous;
--> statement-breakpoint
CREATE INDEX family_category_state ON family_entries(category,state);
--> statement-breakpoint
ALTER TABLE family_events ADD COLUMN refund_rupees INTEGER;
--> statement-breakpoint
CREATE TRIGGER family_withdrawal_log AFTER UPDATE OF state ON family_entries
WHEN OLD.state='confirmed' AND NEW.state='withdrawn'
BEGIN
 INSERT OR IGNORE INTO family_events(id,family_id,kind,category,refund_rupees)
 SELECT NEW.player_id||':withdrawn:'||NEW.category,family_id,'confirmed_withdrawal',NEW.category,0
 FROM family_players WHERE id=NEW.player_id;
END;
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
