SELECT name, COALESCE(LENGTH(CAST(body AS BLOB)), 0) + COALESCE(LENGTH(bin), 0) AS bytes
FROM Tags
WHERE type IN (SELECT unhex(value) FROM json_each($types));
