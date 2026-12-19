WITH deletions AS (
    SELECT id, target, subjectId, subjectIndex, created, key
    FROM Revisions
    WHERE target = $target AND operation = $operation AND reason IN ($remove, $removeAll)
        AND actor = $user AND json_extract(key, '$.user') = $user
    ORDER BY id DESC
    LIMIT $limit
)
SELECT d.id AS deletionId, d.created AS deletedAt,
    s.id, s.target, s.key, s.active, s.created, s.deleted, s.staticSnapshot,
    p.id AS priorId, p.key AS priorKey, p.operation AS priorOperation, p.snapshot AS priorSnapshot
FROM deletions d
JOIN RevisionSubjects s ON s.target = d.target AND s.id = d.subjectId AND s.key = d.key AND s.active = 0
LEFT JOIN Revisions p ON p.target = d.target AND p.subjectId = d.subjectId AND p.subjectIndex = d.subjectIndex - 1
WHERE NOT EXISTS (
    SELECT 1 FROM Revisions r
    WHERE r.target = d.target AND r.subjectId = d.subjectId AND r.subjectIndex > d.subjectIndex
)
    AND ($ids IS NULL OR d.id IN (SELECT value FROM json_each($ids)))
ORDER BY d.id DESC;
