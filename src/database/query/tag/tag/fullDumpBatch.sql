SELECT Tags.*
FROM json_each($names) AS requested
JOIN Tags ON Tags.name = requested.value
ORDER BY requested.key;
