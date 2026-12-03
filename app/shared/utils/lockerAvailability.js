const clockMinutes = (time) => {
  const [hour, minute] = String(time || '').slice(0, 5).split(':').map(Number);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23
    && Number.isInteger(minute) && minute >= 0 && minute <= 59
    ? hour * 60 + minute
    : null;
};

const clockTime = (minutes) => {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
};

const getLockerAvailabilityWindows = ({
  slot,
  date,
  reservations = [],
  blockedSlots = new Set(),
  occupiedSlots = new Set(),
  availabilityStart = 360,
}) => {
  if (blockedSlots.has(Number(slot)) || occupiedSlots.has(Number(slot))) return [];
  if (!date) return [[360, 1260]];
  if (availabilityStart >= 1260) return [];

  const reservationWindows = reservations
    .filter((reservation) => Number(reservation.slot) === Number(slot) && reservation.date === date)
    .map((reservation) => ({
      start: clockMinutes(reservation.time),
      end: clockMinutes(reservation.endTime) ?? 1260,
    }))
    .filter(({ start, end }) => start !== null && end > 360 && start < 1260 && end > start)
    .map(({ start, end }) => [Math.max(360, start), Math.min(1260, end)])
    .sort((a, b) => a[0] - b[0]);

  const windows = [];
  let cursor = availabilityStart;
  reservationWindows.forEach(([start, end]) => {
    if (start > cursor) windows.push([cursor, start]);
    cursor = Math.max(cursor, end);
  });
  if (cursor < 1260) windows.push([cursor, 1260]);
  return windows.filter(([start, end]) => end - start >= 15);
};

export { clockMinutes, clockTime, getLockerAvailabilityWindows };
