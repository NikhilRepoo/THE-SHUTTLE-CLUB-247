CREATE TABLE tournament_draws (
 category TEXT PRIMARY KEY,
 revision INTEGER NOT NULL DEFAULT 1,
 plan TEXT NOT NULL
);
