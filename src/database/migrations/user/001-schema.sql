-- up
CREATE TABLE Users (
    id TEXT PRIMARY KEY CHECK (trim(id) != ''),
    username TEXT NOT NULL CHECK (trim(username) != ''),
    globalName TEXT,
    usernameKey TEXT NOT NULL,
    globalNameKey TEXT,
    bot INTEGER NOT NULL CHECK (bot IN (0, 1)),
    firstSeen INTEGER NOT NULL CHECK (firstSeen >= 0),
    lastSeen INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL CHECK (updatedAt BETWEEN firstSeen AND lastSeen)
) STRICT;

CREATE INDEX idx_Users_usernameKey ON Users (usernameKey);
CREATE INDEX idx_Users_globalNameKey ON Users (globalNameKey);

-- down
DROP TABLE Users;
