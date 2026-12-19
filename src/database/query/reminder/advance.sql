UPDATE Reminders SET nextAt = $successor
WHERE id = $id AND user = $user AND start = $start AND nextAt = $nextAt
    AND end IS $end AND interval IS $interval;
