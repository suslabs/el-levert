INSERT INTO Usage (name, count) SELECT $newName, count FROM Usage WHERE name = $oldName
ON CONFLICT(name) DO UPDATE SET count = coalesce(Usage.count, 0) + coalesce(excluded.count, 0);
