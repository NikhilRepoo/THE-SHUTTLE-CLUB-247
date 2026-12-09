CREATE TABLE registrations (
 id TEXT PRIMARY KEY,
 email TEXT NOT NULL,
 player TEXT NOT NULL,
 dob TEXT NOT NULL,
 guardian TEXT NOT NULL,
 phone TEXT NOT NULL,
 category TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','rejected')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
