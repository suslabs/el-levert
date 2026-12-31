INSERT INTO Users (id, username, globalName, usernameKey, globalNameKey, bot, firstSeen, lastSeen, updatedAt)
SELECT value ->> 'id', value ->> 'username', value ->> 'globalName',
    value ->> 'usernameKey', value ->> 'globalNameKey', value ->> 'bot',
    value ->> 'firstSeen', value ->> 'lastSeen', value ->> 'updatedAt'
FROM json_each($records) WHERE true
ON CONFLICT(id) DO UPDATE SET
    firstSeen = min(firstSeen, excluded.firstSeen),
    lastSeen = max(lastSeen, excluded.lastSeen),
    username = CASE WHEN excluded.lastSeen >= lastSeen THEN excluded.username ELSE username END,
    globalName = CASE WHEN excluded.lastSeen >= lastSeen THEN excluded.globalName ELSE globalName END,
    usernameKey = CASE WHEN excluded.lastSeen >= lastSeen THEN excluded.usernameKey ELSE usernameKey END,
    globalNameKey = CASE WHEN excluded.lastSeen >= lastSeen THEN excluded.globalNameKey ELSE globalNameKey END,
    bot = CASE WHEN excluded.lastSeen >= lastSeen THEN excluded.bot ELSE bot END,
    updatedAt = CASE
        WHEN excluded.lastSeen >= lastSeen AND (username, globalName, bot) IS NOT
            (excluded.username, excluded.globalName, excluded.bot) THEN excluded.updatedAt
        ELSE updatedAt
    END
WHERE excluded.firstSeen < firstSeen OR excluded.lastSeen >= lastSeen + $interval
    OR (excluded.lastSeen >= lastSeen AND (username, globalName, bot) IS NOT
        (excluded.username, excluded.globalName, excluded.bot));
