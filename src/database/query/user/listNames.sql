SELECT id, username, globalName FROM Users WHERE id > $after ORDER BY id LIMIT $limit;
