SELECT user, count FROM Quotas WHERE count > 0 ORDER BY count DESC, user ASC LIMIT $limit OFFSET $offset;
