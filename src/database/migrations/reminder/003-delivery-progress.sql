-- up
CREATE TABLE Reminders_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL CHECK (trim(user) != ''),
    createdAt INTEGER DEFAULT NULL,
    start INTEGER NOT NULL,
    nextAt INTEGER NOT NULL,
    end INTEGER DEFAULT NULL,
    msg TEXT DEFAULT NULL CHECK (msg IS NULL OR trim(msg) != ''),
    interval ANY DEFAULT NULL
) STRICT;

INSERT INTO sqlite_sequence (name, seq)
SELECT 'Reminders_new', seq FROM sqlite_sequence WHERE name = 'Reminders';

INSERT INTO Reminders_new (id, user, start, nextAt, end, msg, interval)
SELECT id, user, start, start, end, msg, interval FROM Reminders;

DROP TABLE Reminders;
ALTER TABLE Reminders_new RENAME TO Reminders;
CREATE INDEX idx_Reminders_user ON Reminders (user);
CREATE INDEX idx_Reminders_start ON Reminders (start);

-- down
CREATE TABLE Reminders_old (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL CHECK (trim(user) != ''),
    start INTEGER,
    end INTEGER DEFAULT NULL,
    msg TEXT DEFAULT NULL CHECK (msg IS NULL OR trim(msg) != ''),
    interval ANY DEFAULT NULL
) STRICT;

INSERT INTO sqlite_sequence (name, seq)
SELECT 'Reminders_old', seq FROM sqlite_sequence WHERE name = 'Reminders';

INSERT INTO Reminders_old (id, user, start, end, msg, interval)
SELECT id, user, nextAt, end, msg, interval FROM Reminders;

DROP TABLE Reminders;
ALTER TABLE Reminders_old RENAME TO Reminders;
CREATE INDEX idx_Reminders_user ON Reminders (user);
CREATE INDEX idx_Reminders_start ON Reminders (start);
