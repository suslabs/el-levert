UPDATE Tags SET aliasName = $newName WHERE aliasName = $name RETURNING *;
