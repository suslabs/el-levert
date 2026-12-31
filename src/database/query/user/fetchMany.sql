SELECT id, username, globalName, bot, firstSeen, lastSeen, updatedAt
FROM Users WHERE id IN (SELECT value FROM json_each($ids));
