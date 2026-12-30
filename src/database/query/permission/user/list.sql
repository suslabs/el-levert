SELECT * FROM Users WHERE "group" IN (SELECT value FROM json_each($groups)) ORDER BY "group", id;
