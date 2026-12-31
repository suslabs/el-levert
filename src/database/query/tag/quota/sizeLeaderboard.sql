SELECT user, quota FROM Quotas WHERE quota > 0 ORDER BY quota DESC, user ASC LIMIT $limit OFFSET $offset;
