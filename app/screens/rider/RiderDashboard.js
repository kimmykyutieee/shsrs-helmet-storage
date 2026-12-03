import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../../shared/hooks/useApp';
import { today, fd, greet } from '../../shared/utils/date';
import { clockTime, getLockerAvailabilityWindows } from '../../shared/utils/lockerAvailability';
import { Layout, Btn } from '../../components';
import { staticStyles } from '../../components/rider.styles';

function OverviewMetric({ label, value, suffix }) {
  const { c } = useApp();
  return (
    <View style={staticStyles.riderHomeMetric}>
      <Text style={[staticStyles.riderHomeMetricLabel, { color:c.muted }]}>{label}</Text>
      <Text style={[staticStyles.riderHomeMetricValue, { color:c.text }]}>{value}</Text>
      <Text style={[staticStyles.riderHomeMetricSuffix, { color:c.muted }]}>{suffix}</Text>
    </View>
  );
}

function Dashboard() {
  const { db, me, mine, nav, c, s } = useApp();
  const [clockNow, setClockNow] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setClockNow(new Date()), 30000);
    return () => clearInterval(interval);
  }, []);

  const reservations = mine().filter((reservation) => !['Cancelled', 'Expired', 'Pending Refund Verification'].includes(reservation.status));
  const todayDate = today();
  const availabilityStart = Math.max(360, clockNow.getHours() * 60 + clockNow.getMinutes() + 1);
  const blockedSlots = new Set([
    ...(db.blocked || []).map(Number),
    ...(db.slots || []).filter((slot) => slot.blocked).map((slot) => Number(slot.slot)),
  ]);
  const occupiedSlots = new Set(
    (db.slotReservations || []).filter((reservation) => Number(reservation.stored) === 1).map((reservation) => Number(reservation.slot))
  );
  const availabilityRows = (db.slots || [])
    .map((locker) => ({
      slot: Number(locker.slot),
      windows: getLockerAvailabilityWindows({
        slot: locker.slot,
        date: todayDate,
        reservations: db.slotReservations || [],
        blockedSlots,
        occupiedSlots,
        availabilityStart,
      }),
    }))
    .filter(({ windows }) => windows.length > 0);

  return (
    <Layout cur="dashboard" title={`${greet()}, ${me.name.split(' ')[0]}!`} subtitle="Your reservations and available lockers.">
      <View style={staticStyles.riderHomePrimaryAction}>
        <Btn full icon="add" variant="gold" label="Reserve a locker" onPress={() => nav('reservations')} />
      </View>

      <View style={[s.card, staticStyles.riderHomeSummaryCard]}>
        <OverviewMetric label="MY RESERVATIONS" value={reservations.length} suffix="on your account" />
        <View style={[staticStyles.riderHomeSummaryDividerVertical, { backgroundColor:c.line }]} />
        <OverviewMetric label="AVAILABLE TODAY" value={availabilityRows.length} suffix="lockers with open times" />
      </View>

      <View style={[s.card, staticStyles.riderHomeAvailabilityCard]}>
        <View style={staticStyles.riderHomeAvailabilityHeader}>
          <View style={staticStyles.riderHomeAvailabilityHeading}>
            <Text style={[staticStyles.riderHomeAvailabilityTitle, { color:c.text }]}>Available time windows</Text>
            <Text style={[staticStyles.riderHomeAvailabilitySubtitle, { color:c.muted }]}>{fd(todayDate)} · 6:00 AM–9:00 PM</Text>
          </View>
          <View style={[staticStyles.riderHomeAvailabilityCount, { backgroundColor:c.goldBg }]}>
            <Text style={[staticStyles.riderHomeAvailabilityCountText, { color:c.gold }]}>{availabilityRows.length} available</Text>
          </View>
        </View>
        {availabilityRows.length > 0 ? availabilityRows.map(({ slot, windows }) => (
          <View key={slot} style={[staticStyles.riderHomeAvailabilityItem, { borderTopColor:c.line }]}>
            <Text style={[staticStyles.riderHomeAvailabilitySlot, { color:c.text }]}>Locker {slot}</Text>
            <View style={staticStyles.riderHomeAvailabilityWindows}>
              {windows.map(([start, end]) => (
                <View key={`${start}-${end}`} style={[staticStyles.riderHomeAvailabilityWindow, { backgroundColor:c.soft, borderColor:c.line }]}>
                  <Text style={[staticStyles.riderHomeAvailabilityTime, { color:c.text }]}>{clockTime(start)} – {clockTime(end)}</Text>
                </View>
              ))}
            </View>
          </View>
        )) : (
          <View style={[staticStyles.riderHomeAvailabilityEmpty, { backgroundColor:c.soft }]}>
            <Ionicons name="time-outline" size={20} color={c.muted} />
            <Text style={[staticStyles.riderHomeAvailabilityEmptyText, { color:c.muted }]}>
              No 15-minute availability windows remain today. Try another date when reserving.
            </Text>
          </View>
        )}
      </View>
    </Layout>
  );
}

export default Dashboard;
