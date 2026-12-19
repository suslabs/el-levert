UPDATE Reminders SET start = $start, nextAt = $nextAt, end = $end, interval = $interval
WHERE id = $id AND user = $user;
