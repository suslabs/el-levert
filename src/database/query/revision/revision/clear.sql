DELETE FROM Revisions
WHERE target = $target
    AND ($subjectId IS NULL OR subjectId = $subjectId)
    AND ($id IS NULL OR CASE WHEN $subjectId IS NOT NULL THEN subjectIndex = $id ELSE id = $id END)
    AND (
        ($fromId IS NULL AND $toId IS NULL) OR
        (
            CASE WHEN $subjectId IS NOT NULL
                THEN ($fromId IS NULL OR subjectIndex >= $fromId) AND ($toId IS NULL OR subjectIndex <= $toId)
                ELSE ($fromId IS NULL OR id >= $fromId) AND ($toId IS NULL OR id <= $toId)
            END
        )
    )
    AND ($from IS NULL OR created >= $from)
    AND ($to IS NULL OR created <= $to);
