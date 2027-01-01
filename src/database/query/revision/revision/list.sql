SELECT id, target, subjectId, subjectIndex, operation, actor, created, key, changed, NULL AS snapshot, revertOf, restores, reason
FROM Revisions
WHERE ($target IS NULL OR target = $target)
    AND ($subjectId IS NULL OR subjectId = $subjectId)
    AND ($keyUser IS NULL OR json_extract(key, '$.user') = $keyUser)
    AND ($actor IS NULL OR actor = $actor)
    AND ($operation IS NULL OR operation = $operation)
    AND ($hidden IS NULL OR operation NOT IN (SELECT value FROM json_each($hidden)))
    AND ($from IS NULL OR created >= $from)
    AND ($to IS NULL OR created <= $to)
ORDER BY created DESC, id DESC
LIMIT $limit OFFSET $offset;
