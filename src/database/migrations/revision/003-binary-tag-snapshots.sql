-- up
WITH TagHistory AS (
    SELECT
        id,
        LAG(json_type(snapshot, '$.bin') = 'text') OVER (PARTITION BY subjectId ORDER BY created, id) AS wasBinary
    FROM Revisions
    WHERE target = 'tag'
)
UPDATE Revisions AS rev
SET
    snapshot = json_set(rev.snapshot, '$.body', NULL),
    changed = CASE
        WHEN history.wasBinary AND EXISTS (SELECT 1 FROM json_each(rev.changed) WHERE value = 'bin')
            THEN (SELECT json_group_array(value) FROM json_each(rev.changed) WHERE value != 'body')
        ELSE rev.changed
    END
FROM TagHistory AS history
WHERE rev.id = history.id
    AND json_type(rev.snapshot, '$.bin') = 'text'
    AND json_type(rev.snapshot, '$.body') = 'object';

-- down
SELECT 1;
