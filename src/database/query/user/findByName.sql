SELECT id, username, globalName, bot, firstSeen, lastSeen, updatedAt
FROM Users WHERE usernameKey = $name OR globalNameKey = $name;
