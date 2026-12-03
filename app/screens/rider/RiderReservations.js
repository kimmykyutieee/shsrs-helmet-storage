import React, { useState, useEffect } from 'react';
import { AppState, View, Text, TextInput, Image, Platform, ScrollView, TouchableOpacity } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../../shared/hooks/useApp';
import { createReservation, cancelReservation, requestReservationExtension } from '../../services/reservationService';
import { submitPayment } from '../../services/paymentService';
import { dt, fd, ft, today, ymd, durationLabel, isPast, esc } from '../../shared/utils/date';
import { clockMinutes, clockTime, getLockerAvailabilityWindows } from '../../shared/utils/lockerAvailability';
import { sharePdf, confirmBox } from '../../shared/utils/actions';
import { PAYMENT_CURRENCY } from '../../shared/constants/config';
import { GOLD } from '../../shared/constants/theme';
import { Layout, SlotGrid, DateTimeFields, Btn, Tag, InfoModal, IconBox } from '../../components';
import { staticStyles, dynamicStyles, riderExportStyles } from '../../components/rider.styles';

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const GCASH_QR = require('../../assets/gcash-qr.png');
const RECEIPT_MIME_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};
const receiptMimeType = (asset) => {
  const mimeType = String(asset.mimeType || '').toLowerCase();
  if (mimeType.startsWith('image/')) return mimeType;
  const filename = String(asset.fileName || asset.uri || '').split(/[?#]/)[0];
  const extension = filename.split('.').pop().toLowerCase();
  return RECEIPT_MIME_TYPES[extension] || 'image/jpeg';
};
const isHeifReceipt = (asset) => {
  const mimeType = String(asset.mimeType || '').toLowerCase();
  const filename = String(asset.fileName || asset.uri || '').split(/[?#]/)[0];
  return /^image\/hei[cf](?:$|-)/.test(mimeType) || /\.(heic|heif)$/i.test(filename);
};
const TIME_HOURS = [
  ...[6,7,8,9,10,11,12].map((hour) => ({ id:`morning-${hour}`, hour })),
  ...[1,2,3,4,5].map((hour) => ({ id:`afternoon-${hour}`, hour })),
  ...[6,7,8,9].map((hour) => ({ id:`evening-${hour}`, hour })),
];
const START_TIME_HOUR_OPTIONS = [
  ...[6,7,8,9,10,11].map((hour) => ({ hour, period:'AM' })),
  { hour:12, period:'PM' },
  ...[1,2,3,4,5,6,7,8,9].map((hour) => ({ hour, period:'PM' })),
];
const MINUTES = Array.from({ length: 60 }, (_, minute) => minute);

const defaultReservationDate = () => {
  const date = new Date();
  if (date.getHours() * 60 + date.getMinutes() >= 1260) date.setDate(date.getDate() + 1);
  return ymd(date);
};
const timeMinutes = ({ hour, minute, period }) => ((hour.hour % 12) + (period === 'PM' ? 12 : 0)) * 60 + minute;
const validTime = (time) => {
  const minutes = timeMinutes(time);
  return minutes >= 360 && minutes <= 1260;
};
const apiTime = (time) => {
  const minutes = timeMinutes(time);
  return `${String(Math.floor(minutes / 60)).padStart(2,'0')}:${String(minutes % 60).padStart(2,'0')}`;
};
const displayTime = (time) => `${String(time.hour.hour).padStart(2,'0')}:${String(time.minute).padStart(2,'0')} ${time.period}`;
const displayDuration = ({ hours, minutes }) => durationLabel(hours * 60 + minutes);
const extensionAvailability = (reservation, slotReservations) => {
  const end = clockMinutes(reservation?.endTime) ?? 1260;
  const nextReservation = (slotReservations || [])
    .filter((item) => Number(item.slot) === Number(reservation?.slot)
      && item.date === reservation?.date
      && !(item.time === reservation?.time)
      && !['Cancelled', 'Used'].includes(item.status)
      && (item.status !== 'Expired' || Number(item.stored) === 1))
    .map((item) => ({
      ...item,
      startMinutes: clockMinutes(item.time),
      endMinutes: Number(item.stored) === 1 ? 1260 : clockMinutes(item.endTime) ?? 1260,
    }))
    .filter((item) => item.startMinutes !== null && item.startMinutes < 1260 && item.endMinutes > end)
    .sort((a, b) => a.startMinutes - b.startMinutes)[0] || null;
  const availableUntil = nextReservation ? Math.max(end, nextReservation.startMinutes) : 1260;
  const maxMinutes = Math.max(0, Math.floor((availableUntil - end) / 15) * 15);
  return { end, nextReservation, availableUntil, maxMinutes };
};
function DetailLine({ label, value, icon, c }) {
  return (
    <View style={staticStyles.riderDetailLine}>
      <View style={[staticStyles.riderDetailIcon, { backgroundColor:c.soft }]}><Ionicons name={icon} size={17} color={c.primary} /></View>
      <View style={staticStyles.riderDetailCopy}>
        <Text style={dynamicStyles.riderDetailLabel({ c })}>{label}</Text>
        <Text style={dynamicStyles.riderDetailValue({ c })}>{value}</Text>
      </View>
    </View>
  );
}

function PaymentQrCard({ amount }) {
  const { c, s } = useApp();
  return (
    <View style={[staticStyles.riderPaymentQrCard, { backgroundColor:c.soft, borderColor:c.line }]}>
      <View style={staticStyles.riderPaymentQrHeader}>
        <Text style={dynamicStyles.riderPaymentQrTitle({ c })}>Scan to pay with GCash</Text>
        <Text style={dynamicStyles.riderPaymentQrAmount({ c })}>PHP {Number(amount).toFixed(2)}</Text>
      </View>
      <Image source={GCASH_QR} style={staticStyles.riderPaymentQrImage} resizeMode="contain" accessibilityLabel="GCash payment QR code" />
      <Text style={[s.muted, staticStyles.riderPaymentQrHint]}>Pay the exact amount shown. Transfer fees may apply. Upload your payment receipt below.</Text>
    </View>
  );
}

function StartingTimeSelector({ value, onChange, onInputValidityChange, isTimeAvailable = () => true, availabilityHint, hasAvailableStartTime, hasValue }) {
  const { c, s } = useApp();
  const [openField, setOpenField] = useState(null);
  const [validationMessage, setValidationMessage] = useState(() => !hasValue || isTimeAvailable(value)
    ? ''
    : "Choose a time that fits this locker's available hours and the selected duration.");
  const [hourSelected, setHourSelected] = useState(hasValue);
  const [minuteSelected, setMinuteSelected] = useState(hasValue);
  const [hourInput, setHourInput] = useState(hasValue ? String(value.hour.hour) : '');
  const [minuteInput, setMinuteInput] = useState(hasValue ? String(value.minute).padStart(2, '0') : '');
  const isSelectableTime = (time) => validTime(time) && isTimeAvailable(time);
  const change = (field, nextValue) => {
    const next = { ...value, [field]:nextValue };
    if (!validTime(next)) {
      setValidationMessage('Starting time must be between 6:00 AM and 9:00 PM.');
      onInputValidityChange(false);
      return;
    }
    const isAvailable = isTimeAvailable(next);
    onChange(next);
    setHourInput(String(next.hour.hour));
    setMinuteInput(String(next.minute).padStart(2, '0'));
    setMinuteSelected(true);
    onInputValidityChange(hourSelected && isAvailable);
    setOpenField(null);
    setValidationMessage(!hourSelected || isAvailable
      ? ''
      : "Choose a time that fits this locker's available hours and the selected duration.");
  };
  const changeNumericInput = (field, text) => {
    const input = text.replace(/\D/g, '').slice(0, 2);
    const parsed = input ? Number(input) : NaN;
    if (field === 'hour') setHourInput(input);
    else setMinuteInput(input);
    const inRange = Number.isInteger(parsed) && (field === 'hour' ? parsed >= 1 && parsed <= 12 : parsed >= 0 && parsed <= 59);
    if (!inRange) {
      const message = field === 'hour' ? 'Enter an hour from 1 to 12.' : 'Enter minutes from 00 to 59.';
      setValidationMessage(message);
      onInputValidityChange(false);
      return;
    }
    const next = field === 'hour'
      ? { ...value, hour:{ id:`typed-${parsed}`, hour:parsed } }
      : { ...value, minute:parsed };
    const isValid = isSelectableTime(next);
    onChange(next);
    if (field === 'hour') setHourSelected(true);
    else setMinuteSelected(true);
    const nextHourSelected = field === 'hour' || hourSelected;
    const nextMinuteSelected = field === 'minute' || minuteSelected;
    onInputValidityChange(nextHourSelected && nextMinuteSelected && isValid);
    setValidationMessage(!nextHourSelected || !nextMinuteSelected || isValid ? '' : validTime(next)
      ? "Choose a time that fits this locker's available hours and the selected duration."
      : 'Starting time must be between 6:00 AM and 9:00 PM.');
  };
  const changeHourOption = (option) => {
    const next = { ...value, hour:option.hour, period:option.period };
    const isAvailable = isSelectableTime(next);
    onChange(next);
    setHourInput(String(next.hour.hour));
    setHourSelected(true);
    onInputValidityChange(minuteSelected && isAvailable);
    setOpenField(null);
    setValidationMessage(!minuteSelected || isAvailable
      ? ''
      : "Choose a time that fits this locker's available hours and the selected duration.");
  };
  const renderNumericField = (field, label, inputValue, disabled = false) => {
    const selected = openField === field;
    return (
      <View style={[staticStyles.riderStartingTimeField, {
        borderColor:selected ? c.gold : c.line,
        backgroundColor:selected ? c.goldBg : c.card,
        opacity:disabled ? 0.45 : 1,
      }]}>
        <Text style={{ color:c.muted, fontSize:12, fontWeight:'700' }}>{label}</Text>
        <View style={staticStyles.riderStartingTimeInputRow}>
          <TextInput
            accessibilityLabel={label}
            keyboardType="number-pad"
            maxLength={2}
            selectTextOnFocus
            editable={!disabled}
            value={inputValue}
            onChangeText={(text) => changeNumericInput(field, text)}
            style={[staticStyles.riderStartingTimeFieldInput, { color:selected ? c.gold : c.text }]}
          />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Scroll ${label.toLowerCase()} options`}
            accessibilityState={{ selected }}
            disabled={disabled}
            onPress={() => setOpenField(selected ? null : field)}
            style={staticStyles.riderStartingTimeInputToggle}
          >
            <Ionicons name="chevron-down" size={16} color={selected ? c.gold : c.muted} />
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const availableHours = START_TIME_HOUR_OPTIONS
    .filter(({ hour, period }) => MINUTES.some((minute) =>
      isSelectableTime({ ...value, hour:{ id:`available-${period}-${hour}`, hour }, minute, period })))
    .map(({ hour, period }) => ({ hour:{ id:`available-${period}-${hour}`, hour }, period }));
  const previewTime = hourSelected
    ? `${String(value.hour.hour).padStart(2,'0')}:${minuteSelected ? String(value.minute).padStart(2,'0') : '--'} ${value.period}`
    : '--:-- --';

  return (
    <View>
      {availabilityHint ? <Text style={s.muted}>{availabilityHint}</Text> : null}
      {hasAvailableStartTime === false ? (
        <Text style={[staticStyles.riderDurationError, { color:c.bad }]}>
          No starting time fits this locker and the current reservation requirements.
        </Text>
      ) : null}
      <View style={[staticStyles.riderStartingTimePreview, { backgroundColor:c.goldBg, borderColor:c.line, marginTop:12 }]}>
        <Text style={{ color:c.muted, fontSize:12, fontWeight:'700' }}>SELECTED START TIME</Text>
        <Text style={{ color:c.text, fontSize:24, fontWeight:'800', marginTop:3 }}>{previewTime}</Text>
      </View>
      <View style={staticStyles.riderStartingTimeFields}>
        {renderNumericField('hour', 'Hour', hourInput)}
        {renderNumericField('minute', 'Minutes', minuteInput, !hourSelected)}
      </View>
      {openField === 'hour' ? (
        <View style={[staticStyles.riderStartingTimeOptions, { backgroundColor:c.soft, borderColor:c.line }]}>
          <ScrollView style={staticStyles.riderStartingTimeScroll} contentContainerStyle={staticStyles.riderStartingTimeHourGrid}>
            {availableHours.map((option) => {
              const selected = value.hour.hour === option.hour.hour && value.period === option.period;
              return (
                <TouchableOpacity key={`${option.period}-${option.hour.hour}`} accessibilityRole="button" accessibilityState={{ selected }}
                  onPress={() => changeHourOption(option)}
                  style={[staticStyles.riderStartingTimeHourButton, {
                    borderColor:selected ? c.gold : c.line,
                    backgroundColor:selected ? c.goldBg : c.card,
                  }]}>
                  <Text style={{ color:selected ? c.gold : c.text, fontWeight:selected ? '800' : '600' }}>{String(option.hour.hour).padStart(2,'0')} {option.period}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
      {openField === 'minute' ? (
        <View style={[staticStyles.riderStartingTimeOptions, { backgroundColor:c.soft, borderColor:c.line }]}>
          <ScrollView style={staticStyles.riderStartingTimeScroll} contentContainerStyle={staticStyles.riderStartingTimeMinuteRow}>
            {MINUTES.filter((minute) => isSelectableTime({ ...value, minute })).map((minute) => {
              const selected = value.minute === minute;
              return (
                <TouchableOpacity key={minute} accessibilityRole="button" accessibilityState={{ selected }}
                  onPress={() => change('minute', minute)}
                  style={[staticStyles.riderStartingTimeMinuteButton, {
                    borderColor:selected ? c.gold : c.line,
                    backgroundColor:selected ? c.goldBg : c.card,
                  }]}>
                  <Text style={{ color:selected ? c.gold : c.text, fontWeight:selected ? '800' : '600' }}>{String(minute).padStart(2,'0')}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
      {validationMessage ? <Text style={[staticStyles.riderStartingTimeError, { color:c.bad }]}>{validationMessage}</Text> : null}
    </View>
  );
}

function DurationSelector({ value, onChange, maxDurationMinutes, availabilityHint }) {
  const { c, s } = useApp();
  const hours = [0,1,2,3,4];
  const minutes = [0,15,30,45];
  const [validationMessage, setValidationMessage] = useState('');
  const isAllowedDuration = (duration) => {
    const total = duration.hours * 60 + duration.minutes;
    return total >= 15 && total <= Math.min(270, maxDurationMinutes);
  };
  const availableHours = hours.filter((hour) =>
    minutes.some((minute) => isAllowedDuration({ hours:hour, minutes:minute })));
  const availableMinutes = minutes.filter((minute) =>
    isAllowedDuration({ hours:value.hours, minutes:minute }));
  const change = (field, nextValue) => {
    let next = { ...value, [field]:nextValue };
    if (field === 'hours' && !isAllowedDuration(next)) {
      const compatibleMinutes = minutes.filter((minute) =>
        isAllowedDuration({ hours:nextValue, minutes:minute }));
      if (!compatibleMinutes.length) return;
      const clampedMinute = compatibleMinutes.includes(value.minutes)
        ? value.minutes
        : nextValue * 60 + value.minutes < 15
          ? compatibleMinutes[0]
          : compatibleMinutes[compatibleMinutes.length - 1];
      next = { ...next, minutes:clampedMinute };
    }
    if (!isAllowedDuration(next)) return;
    onChange(next);
    setValidationMessage('');
  };
  const summary = displayDuration(value);
  const invalidDuration = !isAllowedDuration(value);

  return (
    <View>
      {availabilityHint ? <Text style={[s.muted, { marginBottom:12 }]}>{availabilityHint}</Text> : null}
      {maxDurationMinutes < 15 ? (
        <Text style={[staticStyles.riderDurationError, { color:c.bad }]}>
          No duration of at least 15 minutes fits the available time.
        </Text>
      ) : null}
      <View style={staticStyles.riderDurationSection}>
        <Text style={[staticStyles.riderDurationLabel, { color:c.text }]}>Hours</Text>
        <View style={staticStyles.riderDurationOptions}>
          {hours.map((hour) => {
            const selected = value.hours === hour;
            const available = availableHours.includes(hour);
            return (
              <TouchableOpacity key={hour} accessibilityRole="button" accessibilityState={{ selected, disabled:!available }}
                disabled={!available}
                onPress={() => change('hours', hour)}
                style={[staticStyles.riderDurationOption, {
                  borderColor:selected ? c.gold : c.line,
                  backgroundColor:selected ? c.goldBg : c.card,
                  opacity:available ? 1 : 0.45,
                }]}>
                <Text style={{ color:selected ? c.gold : c.text, fontWeight:selected ? '800' : '600' }}>
                  {hour} {hour === 1 ? 'hour' : 'hours'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <View style={staticStyles.riderDurationSection}>
        <Text style={[staticStyles.riderDurationLabel, { color:c.text }]}>Minutes</Text>
        <View style={staticStyles.riderDurationOptions}>
          {minutes.map((minute) => {
            const selected = value.minutes === minute;
            const available = availableMinutes.includes(minute);
            return (
              <TouchableOpacity key={minute} accessibilityRole="button" accessibilityState={{ selected, disabled:!available }}
                disabled={!available}
                onPress={() => change('minutes', minute)}
                style={[staticStyles.riderDurationOption, {
                  borderColor:selected ? c.gold : c.line,
                  backgroundColor:selected ? c.goldBg : c.card,
                  opacity:available ? 1 : 0.45,
                }]}>
                <Text style={{ color:selected ? c.gold : c.text, fontWeight:selected ? '800' : '600' }}>
                  {String(minute).padStart(2,'0')} minutes
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <View style={[staticStyles.riderDurationSummary, { backgroundColor:c.soft, borderColor:c.line }]}>
        <Text style={{ color:c.muted, fontSize:12, fontWeight:'700' }}>SELECTED DURATION</Text>
        <Text style={{ color:c.text, fontSize:18, fontWeight:'800', marginTop:4 }}>{summary}</Text>
      </View>
      {validationMessage || (invalidDuration && maxDurationMinutes >= 15) ? (
        <Text style={[staticStyles.riderDurationError, { color:c.bad }]}>
          {validationMessage || 'Choose a duration that fits the available time.'}
        </Text>
      ) : null}
    </View>
  );
}

function Reservations({ mode = 'booking' }) {
  const { db, refresh, me, mine, nav, toast, s, c, wide } = useApp();
  const [clockNow, setClockNow] = useState(() => new Date());
  const [sel, setSel] = useState(0);
  const [availabilityModalVisible, setAvailabilityModalVisible] = useState(false);
  const [rd, setRd] = useState(defaultReservationDate);
  const [startTime, setStartTime] = useState({ hour:TIME_HOURS.find((option) => option.id === 'morning-8'), minute:0, period:'AM' });
  const [startTimeChosen, setStartTimeChosen] = useState(false);
  const [startTimeDraft, setStartTimeDraft] = useState(startTime);
  const [startTimeInputValid, setStartTimeInputValid] = useState(true);
  const [startTimeModal, setStartTimeModal] = useState(false);
  const [duration, setDuration] = useState({ hours:1, minutes:0 });
  const [durationChosen, setDurationChosen] = useState(false);
  const [durationDraft, setDurationDraft] = useState(duration);
  const [durationModal, setDurationModal] = useState(false);
  const [wholeDay, setWholeDay] = useState(false);
  const [qi, setQi] = useState(''); const [q, setQ] = useState('');
  const [reservationSection, setReservationSection] = useState('history');
  const [historyFilter, setHistoryFilter] = useState('All');
  const [historyDetails, setHistoryDetails] = useState(null);
  const [er, setEr] = useState('');
  const [payFor, setPayFor] = useState(null);
  const [receipt, setReceipt] = useState('');
  const [receiptFile, setReceiptFile] = useState(null);
  const [paymentError, setPaymentError] = useState('');
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [extensionFor, setExtensionFor] = useState(null);
  const [extensionMinutes, setExtensionMinutes] = useState(30);
  const [extensionReceipt, setExtensionReceipt] = useState('');
  const [extensionReceiptFile, setExtensionReceiptFile] = useState(null);
  const [extensionError, setExtensionError] = useState('');
  const [extensionBusy, setExtensionBusy] = useState(false);
  const [extensionTick, setExtensionTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setClockNow(new Date()), 15000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setClockNow(new Date());
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);
  const extensionReservation = extensionFor ? (db.res || []).find((r) => r.id === extensionFor) : null;
  const isLateRetrievalExtension = extensionReservation?.status === 'Expired' && Number(extensionReservation?.stored) === 1;
  useEffect(() => {
    if (!extensionFor || !isLateRetrievalExtension) return undefined;
    const id = setInterval(() => setExtensionTick((t) => t + 1), 30000);
    return () => clearInterval(id);
  }, [extensionFor, isLateRetrievalExtension]);
  const lateExtensionMinutes = (() => {
    if (!isLateRetrievalExtension || !extensionReservation) return 15;
    const grace = extensionReservation.graceDeadline ? new Date(extensionReservation.graceDeadline).getTime() : NaN;
    if (!Number.isFinite(grace)) return 15;
    return Math.max(15, Math.ceil(Math.max(0, Date.now() - grace) / (15 * 60000)) * 15 + 0 * extensionTick);
  })();
  const effectiveExtensionMinutes = isLateRetrievalExtension ? lateExtensionMinutes : extensionMinutes;
  const extensionFee = (effectiveExtensionMinutes / 15) * 5;
  const extensionDurationLabel = durationLabel(effectiveExtensionMinutes);
  const extensionWindow = extensionAvailability(extensionReservation, db.slotReservations);
  const extensionOptions = [15,30,45,60,90,120].filter((minutes) => minutes <= extensionWindow.maxMinutes);
  const extensionCanFit = extensionWindow.maxMinutes >= 15
    && (isLateRetrievalExtension ? effectiveExtensionMinutes <= extensionWindow.maxMinutes : extensionMinutes <= extensionWindow.maxMinutes);
  const extensionAvailabilityMessage = extensionWindow.nextReservation
    ? extensionWindow.maxMinutes
      ? `Your reservation ends at ${clockTime(extensionWindow.end)}. The next locker reservation starts at ${clockTime(extensionWindow.nextReservation.startMinutes)}. You can request up to ${durationLabel(extensionWindow.maxMinutes)} more, ending by ${clockTime(extensionWindow.availableUntil)}.`
      : extensionWindow.nextReservation.startMinutes < extensionWindow.end
        ? 'Another reservation already occupies the time after your scheduled end, so no extension is available.'
        : `Your reservation ends at ${clockTime(extensionWindow.end)}. The next booking starts at ${clockTime(extensionWindow.nextReservation.startMinutes)}, leaving less than the 15-minute minimum extension.`
    : extensionWindow.maxMinutes
      ? `Your reservation ends at ${clockTime(extensionWindow.end)}. No later booking is scheduled, so you can request up to ${durationLabel(extensionWindow.maxMinutes)} more, until 9:00 PM.`
      : 'Your reservation ends at 9:00 PM. No extension time remains today.';
  const extensionUnavailableMessage = extensionWindow.maxMinutes < 15
    ? 'No extension is available because less than 15 minutes remain before the next reservation or closing time.'
    : isLateRetrievalExtension && effectiveExtensionMinutes > extensionWindow.maxMinutes
      ? `The late extension requires ${durationLabel(effectiveExtensionMinutes)}, but only ${durationLabel(extensionWindow.maxMinutes)} remain before the next reservation or closing time.`
      : `The selected extension exceeds the available ${durationLabel(extensionWindow.maxMinutes)}. Choose a shorter duration.`;

  const paymentFor = (id) => (db.payments || []).filter((payment) => payment.reservationId === id).sort((a, b) => b.id - a.id)[0];

  const parsedStart = apiTime(startTime);
  const startMinutes = timeMinutes(startTime);
  const durationMinutes = duration.hours * 60 + duration.minutes;
  const totalPrice = wholeDay ? 100 : (durationMinutes / 15) * 5;
  const endTimeFor = () => {
    const end = wholeDay ? 21 * 60 : startMinutes + durationMinutes;
    return end > 21 * 60 ? 'After 9:00 PM' : clockTime(end);
  };
  const currentMinute = clockNow.getHours() * 60 + clockNow.getMinutes() + 1;
  const availabilityStart = rd === today() ? Math.max(360, currentMinute) : 360;
  const physicallyOccupied = new Set((db.slotReservations || []).filter((r) => Number(r.stored) === 1).map((r) => Number(r.slot)));
  const blockedSlots = new Set((db.blocked || []).map(Number));
  const availabilityForSlot = (slot) => getLockerAvailabilityWindows({
    slot,
    date: rd,
    reservations: db.slotReservations || [],
    blockedSlots,
    occupiedSlots: physicallyOccupied,
    availabilityStart,
  });
  const slotNumbers = Array.from({ length:12 }, (_, index) => index + 1);
  const availabilityBySlot = new Map(slotNumbers.map((slot) => [slot, availabilityForSlot(slot)]));
  const taken = new Set(slotNumbers.filter((slot) => availabilityBySlot.get(slot).length === 0));
  const availabilityStatus = {};
  slotNumbers.forEach((slot) => {
    const windows = availabilityBySlot.get(slot);
    availabilityStatus[slot] = blockedSlots.has(slot)
      ? 'Maintenance'
      : physicallyOccupied.has(slot)
        ? 'Occupied'
        : !windows.length
            ? rd === today() && availabilityStart >= 1260 ? 'Closed today'
              : rd === today() && availabilityStart + 15 > 1260 ? 'No time left' : 'Reserved'
          : windows.length === 1 && windows[0][0] === availabilityStart && windows[0][1] === 1260 ? 'Available' : 'Limited hours';
  });
  const eff = blockedSlots.has(Number(sel)) || taken.has(Number(sel)) ? 0 : sel;
  const selectedSlotWindows = availabilityBySlot.get(Number(sel)) || [];
  const selectedStartWindow = startTimeChosen
    ? selectedSlotWindows.find(([start, end]) => startMinutes >= start && startMinutes < end)
    : null;
  const longestSlotWindowMinutes = selectedSlotWindows.reduce((longest, [start, end]) =>
    Math.max(longest, end - start), 0);
  const durationTimeRemaining = !sel || !rd
    ? startTimeChosen ? 1260 - startMinutes : 270
    : selectedStartWindow ? selectedStartWindow[1] - startMinutes : longestSlotWindowMinutes;
  const maxDurationMinutes = Math.floor(Math.min(270, Math.max(0, durationTimeRemaining)) / 15) * 15;
  const startTimeDuration = durationChosen ? durationMinutes : 15;
  const timeFitsAvailability = (time) => {
    if (!validTime(time)) return false;
    if (!sel || !rd) return true;
    const start = timeMinutes(time);
    const end = wholeDay ? 1260 : start + startTimeDuration;
    return selectedSlotWindows.some(([windowStart, windowEnd]) =>
      start >= windowStart && end <= windowEnd && (!wholeDay || start < 1260));
  };
  const hasAvailableStartTime = !sel || !rd || selectedSlotWindows.some(([start, end]) =>
    wholeDay ? start < 1260 && end >= 1260 : end - start >= startTimeDuration);
  const requestedEndMinutes = wholeDay ? 1260 : startMinutes + durationMinutes;
  const scheduleIsAvailable = selectedSlotWindows.some(([start, end]) => startMinutes >= start && requestedEndMinutes <= end);
  const hasCompleteSchedule = startTimeChosen && (durationChosen || wholeDay);
  const availableTimeText = selectedSlotWindows.map(([start, end]) => `${clockTime(start)} - ${clockTime(end)}`).join(' · ');
  const selectedAvailabilityText = !rd
    ? 'Choose a date to view available time ranges.'
    : !sel
      ? 'Select a locker to view its available time ranges.'
      : blockedSlots.has(Number(sel))
        ? 'This locker is under maintenance.'
        : physicallyOccupied.has(Number(sel))
          ? 'This locker is currently occupied.'
          : rd === today() && availabilityStart >= 1260
            ? 'Reservations are closed for today. Choose another date.'
            : rd === today() && availabilityStart + 15 > 1260
              ? 'Not enough time remains today for a 15-minute reservation. Choose another date.'
          : availableTimeText || 'No available times remain for this locker on this date.';
  const startingTimeAvailabilityHint = !sel || !rd
    ? 'Select a locker and date to see its available time windows.'
    : availableTimeText
          ? `Available periods for Locker ${sel}: ${availableTimeText}. Choose a starting time and duration within one of them.`
          : selectedAvailabilityText;
  const durationAvailabilityHint = !sel || !rd
    ? ''
    : selectedStartWindow
      ? `Starting at ${displayTime(startTime)}, Locker ${sel} is available until ${clockTime(selectedStartWindow[1])}. You can choose up to ${durationLabel(maxDurationMinutes)}.`
      : startTimeChosen && selectedSlotWindows.length
        ? `The selected starting time is unavailable for Locker ${sel}. Choose a time within: ${availableTimeText}.`
      : selectedSlotWindows.length
        ? `Choose a starting time first. The longest available period for Locker ${sel} is ${durationLabel(maxDurationMinutes)}.`
        : selectedAvailabilityText;
  const timeError = !validTime(startTime)
    ? 'Starting time must be between 6:00 AM and 9:00 PM.'
    : startTimeChosen && rd === today() && startMinutes < availabilityStart
      ? 'This starting time has passed. Choose a later time.'
    : wholeDay && startMinutes >= 1260
      ? 'A Whole Day reservation must start before 9:00 PM.'
      : !wholeDay && durationMinutes < 15
        ? 'Choose a duration of at least 15 minutes.'
      : !wholeDay && startMinutes + durationMinutes > 1260
        ? 'Reservation must end by 9:00 PM.'
      : eff && rd && hasCompleteSchedule && !scheduleIsAvailable
        ? `Locker ${eff} is unavailable during the selected time. Available times: ${availableTimeText}.`
        : '';
  const reviewRows = [
    ['Locker', eff ? `Locker ${eff}` : 'Not selected'],
    ['Date', rd ? fd(rd) : 'Not selected'],
    ['Starting time', displayTime(startTime)],
    ['Duration', wholeDay ? `Whole Day (${durationLabel(Math.max(0,1260-startMinutes))})` : displayDuration(duration)],
    ['Ending time', endTimeFor()],
  ];
  const showReservationSummary = Boolean(eff && rd && startTimeChosen && (durationChosen || wholeDay));
  const myReservations = mine().slice().sort((a, b) => Number(b.id) - Number(a.id));
  const nextReservationStart = myReservations
    .filter((reservation) => reservation.status === 'Confirmed')
    .map((reservation) => dt(reservation.date, reservation.time).getTime())
    .filter((timestamp) => timestamp > clockNow.getTime())
    .sort((a, b) => a - b)[0];
  useEffect(() => {
    if (nextReservationStart == null) return undefined;
    const timeout = setTimeout(
      () => setClockNow(new Date()),
      Math.max(0, nextReservationStart - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [nextReservationStart, clockNow]);
  const statusFor = (reservation, payment) => {
    if (reservation.status === 'Cancelled' || reservation.status === 'Canceled') return 'Cancelled';
    if (reservation.status === 'Expired') return 'Expired';
    if (reservation.status === 'Active') return 'Active';
    if (reservation.status === 'Used') return 'Completed';
    if (reservation.status === 'Confirmed') return dt(reservation.date, reservation.time) > clockNow ? 'Upcoming' : 'Confirmed';
    if (payment?.status === 'Pending') return 'Pending Verification';
    return 'Pending Payment';
  };
  const historyGroup = (reservation) => {
    if (['Cancelled', 'Canceled', 'Pending Refund Verification'].includes(reservation.status)) return 'Cancelled';
    if (['Expired', 'Used', 'Completed'].includes(reservation.status) || (isPast(reservation) && reservation.status !== 'Active')) return 'Completed';
    return 'Upcoming';
  };
  const rows = myReservations.filter((reservation) =>
    (historyFilter === 'All' || historyGroup(reservation) === historyFilter)
    && `locker ${reservation.slot} ${reservation.date} ${fd(reservation.date)} ${ft(reservation.time)}`.toLowerCase().includes(q.toLowerCase()));
  const reservationIds = new Set(myReservations.map((reservation) => reservation.id));
  const activities = (db.log || [])
    .filter((entry) => entry.uid === db.me && reservationIds.has(entry.rid))
    .map((entry) => ({
      ...entry,
      key: entry.id,
      title: entry.act === 'Stored' ? 'Store access recorded' : 'Retrieve access recorded',
      status: 'Recorded',
      eventTime: Number(entry.ts),
    }))
    .sort((a, b) => b.eventTime - a.eventTime);
  const selectedActivity = historyDetails?.type === 'activity' ? historyDetails.record : null;
  const selectedReservation = historyDetails?.type === 'reservation'
    ? historyDetails.record
    : historyDetails?.reservation || null;
  const selectedPayment = selectedReservation ? paymentFor(selectedReservation.id) : null;
  const selectedReservationStatus = selectedReservation
    ? selectedReservation.status === 'Pending Refund Verification'
      ? selectedReservation.status
      : statusFor(selectedReservation, selectedPayment)
    : '';
  const selectedPaymentStatus = !selectedPayment ? 'Pending Payment'
    : selectedPayment.status === 'Pending' ? 'Pending Verification'
      : selectedPayment.status === 'Verified' ? 'Verified'
        : 'Rejected';
  const selectedQrAvailable = !!selectedReservation
    && ['Confirmed','Active','Used'].includes(selectedReservation.status)
    && selectedPayment?.status === 'Verified';

  const openStartTimeSelector = () => {
    setClockNow(new Date());
    if (!sel) return setEr('Please select a locker first.');
    if (!eff) return setEr('Choose a date when this locker is available first.');
    setStartTimeDraft(startTime);
    setStartTimeInputValid(startTimeChosen && timeFitsAvailability(startTime));
    setStartTimeModal(true);
  };
  const selectLocker = (slot) => {
    setSel(slot);
    setEr('');
    setAvailabilityModalVisible(true);
  };
  const confirmStartTime = () => {
    if (!eff) {
      setEr('Choose a date when this locker is available first.');
      return;
    }
    if (!validTime(startTimeDraft)) {
      setEr('Starting time must be between 6:00 AM and 9:00 PM.');
      return;
    }
    if (!startTimeInputValid || !timeFitsAvailability(startTimeDraft)) {
      setEr("Choose a starting time that fits this locker's availability and the selected duration.");
      return;
    }
    setStartTime(startTimeDraft);
    setStartTimeChosen(true);
    setStartTimeModal(false);
    setEr('');
  };
  const openDurationSelector = () => {
    if (!sel) return setEr('Please select a locker first.');
    if (!eff) return setEr('Choose a date when this locker is available first.');
    const availableDurations = [0,1,2,3,4].flatMap((hours) => [0,15,30,45]
      .map((minutes) => hours * 60 + minutes))
      .filter((minutes) => minutes >= 15 && minutes <= 270 && minutes <= maxDurationMinutes);
    const currentDuration = duration.hours * 60 + duration.minutes;
    const selectedDuration = availableDurations.includes(currentDuration)
      ? currentDuration
      : availableDurations[availableDurations.length - 1];
    setDurationDraft(selectedDuration == null
      ? duration
      : { hours:Math.floor(selectedDuration / 60), minutes:selectedDuration % 60 });
    setDurationModal(true);
  };
  const confirmDuration = () => {
    const selectedDuration = durationDraft.hours * 60 + durationDraft.minutes;
    if (!eff || selectedDuration < 15 || selectedDuration > maxDurationMinutes) return;
    setDuration(durationDraft);
    setDurationChosen(true);
    setWholeDay(false);
    setDurationModal(false);
    setEr('');
  };

  const book = async () => {
    if (!sel) return setEr('Please select a locker.');
    if (!eff) return setEr(blockedSlots.has(Number(sel))
      ? 'This locker is under maintenance.'
      : physicallyOccupied.has(Number(sel))
        ? 'This locker is currently occupied.'
        : 'No available times remain for this locker on the selected date.');
    if (!rd) return setEr('Please choose a date.');
    if (!startTimeChosen) return setEr('Please choose a starting time.');
    if (!durationChosen && !wholeDay) return setEr('Please choose a duration or select Whole Day.');
    if (timeError) return setEr(timeError);
    if (dt(rd, parsedStart) < new Date()) return setEr('Please choose a future date and time.');
    try {
      const r = await createReservation({
        slot: eff, date: rd, time: parsedStart,
        wholeDay,
        durationMinutes: wholeDay ? undefined : durationMinutes,
      });
      await refresh();
      toast(`Locker ${eff} reserved for ${fd(rd)}.`);
      setSel(0); setRd(defaultReservationDate()); setEr('');
      setStartTimeChosen(false); setDurationChosen(false); setWholeDay(false);
      setPayFor(r.id); setReceipt(''); setReceiptFile(null); setPaymentError('');
    } catch (x) { setEr(x.message); refresh().catch(() => {}); }
  };

  const pickReceipt = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        base64: Platform.OS !== 'web',
      });
      const asset = result?.assets?.[0];
      if (!asset || result.canceled) return;
      let file;
      if (Platform.OS === 'web') {
        const response = await fetch(asset.uri);
        if (!response.ok) throw new Error('Could not read the selected image.');
        const blob = await response.blob();
        if (blob.size > MAX_RECEIPT_BYTES) return setPaymentError('The image must be 5 MB or smaller.');
        if (!blob.size) return setPaymentError('Choose a non-empty image file.');
        file = {
          file: blob,
          name: asset.fileName || `payment-proof-${Date.now()}`,
          type: blob.type || asset.mimeType || 'application/octet-stream',
        };
      } else {
        if (asset.fileSize > MAX_RECEIPT_BYTES) {
          return setPaymentError('The image must be 5 MB or smaller.');
        }
        let base64 = asset.base64;
        let mimeType = receiptMimeType(asset);
        if (isHeifReceipt(asset)) {
          const rendered = await ImageManipulator.manipulate(asset.uri).renderAsync();
          const converted = await rendered.saveAsync({
            format: SaveFormat.JPEG,
            compress: 0.92,
            base64: true,
          });
          base64 = converted.base64;
          mimeType = 'image/jpeg';
        }
        if (!base64) throw new Error('Could not read the selected image. Please choose another image.');
        const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
        const base64Size = Math.floor(base64.length * 3 / 4) - padding;
        if (base64Size > MAX_RECEIPT_BYTES) {
          return setPaymentError('The image must be 5 MB or smaller.');
        }
        file = `data:${mimeType};base64,${base64}`;
      }
      setReceiptFile(file);
      setReceipt(asset.uri);
      setPaymentError('');
    } catch (x) { setPaymentError(x.message); }
  };

  const handleSubmitPayment = async () => {
    if (!receiptFile && !receipt) return setPaymentError('Upload a receipt image.');
    setPaymentBusy(true); setPaymentError('');
    try {
      await submitPayment(payFor, receiptFile || receipt);
      setPayFor(null); setReceipt(''); setReceiptFile(null);
      toast('Payment submitted for Finance review.');
      try { await refresh(); }
      catch (x) { toast(`Payment was submitted, but reservation details could not refresh: ${x.message}`); }
    } catch (x) { setPaymentError(x.message); }
    setPaymentBusy(false);
  };

  const cancel = (id) => confirmBox('Cancel reservation', 'Cancel this reservation?', 'Yes, cancel', async () => {
    try { await cancelReservation(id); await refresh(); toast('Reservation cancelled.'); } catch (x) { toast(x.message); }
  });

  const pickExtensionReceipt = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        base64: Platform.OS !== 'web',
      });
      const asset = result?.assets?.[0];
      if (!asset || result.canceled) return;
      let file;
      if (Platform.OS === 'web') {
        const response = await fetch(asset.uri);
        if (!response.ok) throw new Error('Could not read the selected image.');
        const blob = await response.blob();
        if (blob.size > MAX_RECEIPT_BYTES) return setExtensionError('The image must be 5 MB or smaller.');
        if (!blob.size) return setExtensionError('Choose a non-empty image file.');
        file = {
          file: blob,
          name: asset.fileName || `extension-proof-${Date.now()}`,
          type: blob.type || asset.mimeType || 'application/octet-stream',
        };
      } else {
        if (asset.fileSize > MAX_RECEIPT_BYTES) {
          return setExtensionError('The image must be 5 MB or smaller.');
        }
        let base64 = asset.base64;
        let mimeType = receiptMimeType(asset);
        if (isHeifReceipt(asset)) {
          const rendered = await ImageManipulator.manipulate(asset.uri).renderAsync();
          const converted = await rendered.saveAsync({
            format: SaveFormat.JPEG,
            compress: 0.92,
            base64: true,
          });
          base64 = converted.base64;
          mimeType = 'image/jpeg';
        }
        if (!base64) throw new Error('Could not read the selected image. Please choose another image.');
        const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
        const base64Size = Math.floor(base64.length * 3 / 4) - padding;
        if (base64Size > MAX_RECEIPT_BYTES) {
          return setExtensionError('The image must be 5 MB or smaller.');
        }
        file = `data:${mimeType};base64,${base64}`;
      }
      setExtensionReceiptFile(file);
      setExtensionReceipt(asset.uri);
      setExtensionError('');
    } catch (x) { setExtensionError(x.message); }
  };

  const submitExtension = async () => {
    if (!extensionCanFit) return setExtensionError(extensionUnavailableMessage);
    if (!extensionReceipt && !extensionReceiptFile) return setExtensionError('Upload an extension payment receipt.');
    setExtensionBusy(true); setExtensionError('');
    try {
      await requestReservationExtension(extensionFor, effectiveExtensionMinutes, extensionReceiptFile || extensionReceipt);
      setExtensionFor(null); setExtensionReceipt(''); setExtensionReceiptFile(null);
      toast('Extension submitted for Finance verification.');
      await refresh();
    } catch (x) { setExtensionError(x.message); }
    setExtensionBusy(false);
  };

  const openExtension = (reservation) => {
    const availability = extensionAvailability(reservation, db.slotReservations);
    const options = [15,30,45,60,90,120].filter((minutes) => minutes <= availability.maxMinutes);
    setExtensionFor(reservation.id);
    setExtensionMinutes(options.includes(30) ? 30 : options[0] || 15);
    setExtensionReceipt('');
    setExtensionReceiptFile(null);
    setExtensionError('');
  };

  const payReservation = payFor ? (db.res || []).find((r) => r.id === payFor) : null;
  const payAmount = payReservation?.totalPrice ?? totalPrice;

  const pdf = async () => {
    const r = myReservations;
    if (!r.length) return toast('No reservations to export.');
    const td = riderExportStyles.tableCell;
    const html = `<html><body ${riderExportStyles.reservationBody}><div ${riderExportStyles.reservationHeader}><h2 ${riderExportStyles.reservationTitle}>HelMate</h2><p ${riderExportStyles.reservationMeta}>Reservations for ${esc(me.name)} (${esc(me.email)}) · Generated ${esc(new Date().toLocaleString())}</p></div><table ${riderExportStyles.reservationTable}><thead><tr>${['ID', 'Locker', 'Date', 'Time', 'Status'].map((h) => `<th ${riderExportStyles.reservationHeading}>${h}</th>`).join('')}</tr></thead><tbody>${r.map((x) => `<tr><td ${td}>#${x.id}</td><td ${td}>Locker ${x.slot}</td><td ${td}>${fd(x.date)}</td><td ${td}>${ft(x.time)}</td><td ${td}>${statusFor(x, paymentFor(x.id))}</td></tr>`).join('')}</tbody></table></body></html>`;
    try { await sharePdf(html, toast); } catch (_e) { toast('Could not create the PDF.'); }
  };

  return (
    <Layout cur={mode === 'mine' ? 'myReservations' : 'reservations'} title={mode === 'mine' ? 'My Reservations' : 'Reservation'} subtitle={mode === 'mine' ? 'Review and manage your reservations.' : 'Book a locker.'}>
      <View style={dynamicStyles.cabinetScannerView1({ wide })}>
        {mode !== 'mine' ? <View style={dynamicStyles.riderReservationsView2({ wide })}>
          <View style={s.card}>
            <Text style={s.cardTitle}>Select a locker</Text>
            <Text style={[s.cardSub, staticStyles.cabinetScannerText3]}>Tap a locker to view available times.</Text>
            <SlotGrid taken={taken} blocked={db.blocked} sel={sel} onSel={selectLocker} availabilityStatus={availabilityStatus} allowUnavailableSelection />

            <View style={staticStyles.riderReservationSchedule}>
              <Text style={s.cardTitle}>Pick date &amp; time</Text>
              {sel ? (
                <DateTimeFields date={rd} onDate={setRd} dateOnly />
              ) : (
                <View style={[staticStyles.riderLockerAvailabilityWindow, { backgroundColor:c.soft, borderColor:c.line }]}>
                  <Ionicons name="lock-closed-outline" size={18} color={c.primary} />
                  <Text style={[s.muted, { flex:1 }]}>Select a locker first to choose a date, starting time, and duration.</Text>
                </View>
              )}
              <View style={staticStyles.riderReservationScheduleField}>
                <Text style={s.label}>Starting time</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ disabled:!eff }}
                  disabled={!eff}
                  onPress={openStartTimeSelector}
                  style={[s.input, { minHeight:48, flexDirection:'row', alignItems:'center', justifyContent:'space-between', opacity:eff ? 1 : 0.5 }]}
                >
                  <Text style={startTimeChosen ? dynamicStyles.riderReservationsText18({ c }) : s.muted}>
                    {!sel ? 'Select a locker first' : !eff ? 'Choose an available date first' : startTimeChosen ? displayTime(startTime) : 'Choose Starting Time'}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={staticStyles.riderReservationScheduleField}>
                <Text style={s.label}>Duration</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ disabled:!eff }}
                  disabled={!eff}
                  onPress={openDurationSelector}
                  style={[s.input, { minHeight:48, flexDirection:'row', alignItems:'center', justifyContent:'space-between', opacity:eff ? 1 : 0.5 }]}
                >
                  <Text style={durationChosen || wholeDay ? dynamicStyles.riderReservationsText18({ c }) : s.muted}>
                    {!sel ? 'Select a locker first' : !eff ? 'Choose an available date first' : wholeDay ? 'Whole Day' : durationChosen ? displayDuration(duration) : 'Choose Duration'}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={staticStyles.riderReservationsWholeDay}>
                <Btn small variant={wholeDay ? 'gold' : 'outline'} icon="sunny-outline"
                  label={wholeDay ? 'Whole Day selected ' : !sel ? 'Select a locker first' : !eff ? 'Choose an available date first' : 'Choose Whole Day'}
                  onPress={wholeDay || eff ? () => { setWholeDay(!wholeDay); setEr(''); } : undefined} />
              </View>
            </View>
            {showReservationSummary ? <View style={[s.card, staticStyles.riderReservationsReviewCard, { marginTop:16, borderColor:c.line }]}>
              <View style={staticStyles.riderReservationsReviewHeader}>
                <View>
                  <Text style={dynamicStyles.riderReservationsReviewEyebrow({ c })}>RESERVATION SUMMARY</Text>
                  <Text style={[s.cardTitle, staticStyles.riderReservationsReviewTitle]}>Review reservation</Text>
                </View>
                <Ionicons name="receipt-outline" size={23} color={c.gold} />
              </View>
              <View style={staticStyles.riderReservationsReviewRows}>
                {reviewRows.map(([label, value]) => (
                  <View key={label} style={staticStyles.riderReservationsReviewRow}>
                    <Text style={[s.muted, staticStyles.riderReservationsReviewLabel]}>{label}</Text>
                    <Text style={[staticStyles.riderReservationsReviewValue, { color:c.text }]}>{value}</Text>
                  </View>
                ))}
              </View>
              <View style={[staticStyles.riderReservationsReviewDivider, { borderColor:c.line }]} />
              <View style={staticStyles.riderReservationsReviewTotal}>
                <Text style={[s.muted, staticStyles.riderReservationsReviewTotalLabel]}>Total price</Text>
                <Text style={[staticStyles.riderReservationsReviewAmount, { color:c.text }]}>₱{totalPrice.toFixed(2)}</Text>
              </View>
            </View> : null}
            {timeError ? <View style={dynamicStyles.riderReservationsView5({ c })}><Ionicons name="alert-circle-outline" size={18} color={c.bad} /><Text style={dynamicStyles.riderReservationsText6({ c })}>{timeError}</Text></View> : null}
            {er ? <View style={dynamicStyles.riderReservationsView5({ c })}><Ionicons name="alert-circle-outline" size={18} color={c.bad} /><Text style={dynamicStyles.riderReservationsText6({ c })}>{er}</Text></View> : null}
            <View style={staticStyles.riderReservationsView7}><Btn full icon="checkmark-circle-outline" label="Confirm booking" onPress={book} /></View>
          </View>
        </View> : null}
        {mode !== 'booking' ? <View style={dynamicStyles.riderReservationsView8({ wide })}>
          <View style={[staticStyles.riderReservationsTabs, { borderColor:c.line, backgroundColor:c.soft }]}>
            {[
              ['history', 'Reservation History'],
              ['activity', 'Locker Activity'],
            ].map(([section, title]) => {
              const selected = reservationSection === section;
              const icon = section === 'history' ? 'calendar-outline' : 'time-outline';
              return (
                <TouchableOpacity
                  key={section}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setReservationSection(section)}
                  style={[staticStyles.riderReservationsTab, { backgroundColor:selected ? c.card : 'transparent', borderColor:selected ? c.line : 'transparent' }]}
                >
                  <Ionicons name={icon} size={17} color={selected ? c.primary : c.muted} />
                  <Text style={{ color:selected ? c.text : c.muted, fontFamily:selected ? 'NunitoSansExtraBold' : 'NunitoSansSemiBold', fontWeight:selected ? '800' : '600', textAlign:'center' }}>{title}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {reservationSection === 'history' ? (
            <View style={{ gap:12 }}>
              <View style={[staticStyles.riderReservationsHistoryHeading, { borderBottomColor:c.line }]}>
                <View>
                  <Text style={dynamicStyles.riderReservationsHistoryTitle({ c })}>Reservation history</Text>
                  <Text style={s.cardSub}>All your bookings in one place</Text>
                </View>
                <Text style={[s.cardSub, staticStyles.riderReservationsResultCount, { backgroundColor:c.soft }]}>{rows.length} {rows.length === 1 ? 'reservation' : 'reservations'}</Text>
              </View>
              <View style={[staticStyles.riderReservationsSearch, { backgroundColor:c.card, borderColor:c.line }]}>
                <Ionicons name="search-outline" size={17} color={c.muted} />
                <TextInput style={[s.input, staticStyles.riderReservationsSearchInput]} placeholder="Find a locker or date" placeholderTextColor={c.muted} value={qi} onChangeText={(value) => { setQi(value); setQ(value); }} onSubmitEditing={() => setQ(qi)} returnKeyType="search" />
                {qi ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => { setQi(''); setQ(''); }} style={staticStyles.riderReservationsClearSearch}><Ionicons name="close-circle" size={18} color={c.muted} /></TouchableOpacity> : null}
              </View>
              <View style={staticStyles.riderReservationsHistoryFilters}>
                {['All', 'Upcoming', 'Completed', 'Cancelled'].map((filter) => {
                  const selected = historyFilter === filter;
                  return (
                    <TouchableOpacity
                      key={filter}
                      accessibilityRole="tab"
                      accessibilityState={{ selected }}
                      onPress={() => setHistoryFilter(filter)}
                      style={[staticStyles.riderReservationsHistoryFilter, { backgroundColor:selected ? c.goldBg : c.card, borderColor:selected ? c.gold : c.line }]}
                    >
                      <Text numberOfLines={1} adjustsFontSizeToFit style={{ color:selected ? c.text : c.muted, fontFamily:selected ? 'NunitoSansExtraBold' : 'NunitoSansSemiBold', fontWeight:selected ? '800' : '600', fontSize:11 }}>{filter}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {rows.length ? rows.map((r) => {
                const payment = paymentFor(r.id);
                const status = r.status === 'Pending Refund Verification'
                  ? r.status
                  : statusFor(r, payment);
                const statusTone = ['Cancelled','Expired'].includes(status) ? 'bad'
                  : status === 'Active' ? 'gold'
                    : status === 'Completed' ? 'mute'
                      : ['Pending Payment','Pending Verification','Pending Refund Verification'].includes(status) ? 'gold'
                        : 'ok';
                const canOpenQr = ['Confirmed','Active','Used'].includes(r.status) && payment?.status === 'Verified';
                const canPay = !['Cancelled','Expired','Completed','Active'].includes(status) &&
                  payment?.status !== 'Pending' && payment?.status !== 'Verified';
                const extensionPending = (db.reservationExtensions || []).some((extension) =>
                  extension.reservationId === r.id && extension.status === 'Pending');
                const canExtend = payment?.status === 'Verified'
                  && (['Confirmed','Active'].includes(r.status) || (r.status === 'Expired' && Number(r.stored) === 1))
                  && !extensionPending;
                const canCancel = ['Pending','Confirmed','Active'].includes(r.status);
                return (
                  <View key={r.id} style={dynamicStyles.riderReservationsHistoryCard({ c, isPast, r, GOLD })}>
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={`View details for locker ${r.slot}`}
                        onPress={() => setHistoryDetails({ type:'reservation', record:r })}
                        style={staticStyles.riderReservationsHistoryMain}
                      >
                        <View style={staticStyles.riderReservationsHistoryMeta}>
                          <Text style={dynamicStyles.riderReservationsText18({ c })}>Locker {r.slot}</Text>
                          <Tag kind={statusTone} text={status} />
                        </View>
                        <View style={staticStyles.riderReservationsHistoryInfoRow}>
                          <View style={staticStyles.riderReservationsDateLine}>
                            <Ionicons name="calendar-outline" size={15} color={c.muted} />
                            <Text style={[s.muted, staticStyles.riderReservationsHistoryTime]}>{fd(r.date)} · {ft(r.time)}</Text>
                          </View>
                          {r.totalPrice != null ? <Text style={[staticStyles.riderReservationsHistoryPrice, { color:c.text }]}>₱{Number(r.totalPrice).toFixed(2)}</Text> : null}
                        </View>
                        <View style={staticStyles.riderReservationsHistoryRef}>
                          <Text style={[s.muted, staticStyles.riderReservationsHistoryTime]}>Reservation #{r.id}</Text>
                          <Ionicons name="chevron-forward" size={16} color={c.muted} />
                        </View>
                      </TouchableOpacity>
                    {canOpenQr || canPay || canExtend || canCancel ? <View style={[staticStyles.riderReservationsHistoryActions, { borderTopColor:c.line }]}>
                        {canOpenQr ? <Btn small variant="outline" icon="qr-code-outline" label="View QR" onPress={() => nav('qr', r.id)} /> : null}
                        {canPay ? <Btn small variant="gold" icon="card-outline" label={payment?.status === 'Rejected' ? 'Resubmit payment' : `Pay ${PAYMENT_CURRENCY} ${Number(r.totalPrice || 0).toFixed(2)}`} onPress={() => { setPayFor(r.id); setReceipt(''); setReceiptFile(null); setPaymentError(''); }} /> : null}
                        {canExtend ? <Btn small variant="gold" icon="time-outline" label="Extend Time" onPress={() => openExtension(r)} /> : null}
                        {canCancel ? <Btn small variant="outline" icon="trash-outline" label="Cancel" onPress={() => cancel(r.id)} /> : null}
                    </View> : null}
                  </View>
                );
              }) : (
                <View style={staticStyles.riderReservationsView22}>
                  <IconBox icon="calendar-outline" tone="gold" size={56} />
                  <Text style={s.empty}>{q ? 'No reservations match your search.' : historyFilter === 'All' ? 'No reservations yet.' : `No ${historyFilter.toLowerCase()} reservations.`}</Text>
                </View>
              )}
            </View>
          ) : (
            <View style={{ gap:10 }}>
              <View style={[staticStyles.riderReservationsView9, { marginBottom:0 }]}>
                <View>
                  <Text style={s.cardTitle}>Locker Activity</Text>
                  <Text style={s.cardSub}>Storage and retrieval updates</Text>
                </View>
                <Text style={s.cardSub}>{activities.length} {activities.length === 1 ? 'record' : 'records'}</Text>
              </View>
              {activities.length ? activities.map((activity) => {
                const reservation = myReservations.find((item) => item.id === activity.rid);
                return (
                  <View key={activity.key} style={[dynamicStyles.riderReservationsView14({ c }), staticStyles.riderReservationsActivityRow]}>
                    <View style={{ width:5, backgroundColor:activity.act === 'Stored' ? c.gold : c.primary }} />
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`View details for locker ${activity.slot} activity`}
                      onPress={() => setHistoryDetails({ type:'activity', record:activity, reservation })}
                      style={staticStyles.riderHistoryCardPressable}
                    >
                      <View style={staticStyles.riderReservationsActivityContent}>
                        <View style={[staticStyles.riderReservationsActivityBubble, { backgroundColor:c.goldBg }]}><Ionicons name={activity.act === 'Stored' ? 'arrow-down-outline' : 'arrow-up-outline'} size={18} color={c.gold} /></View>
                        <View style={staticStyles.riderReservationsActivityText}>
                          <Text style={dynamicStyles.riderReservationsText18({ c })}>{activity.title || activity.act}</Text>
                          <Text style={s.muted}>Locker {activity.slot}{Number.isFinite(activity.eventTime) && activity.eventTime > 0 ? ` · ${new Date(activity.eventTime).toLocaleString()}` : ''}</Text>
                        </View>
                      </View>
                      <View style={staticStyles.riderHistoryCardStatus}>
                        <Tag kind="mute" text={activity.status} />
                        <Ionicons name="chevron-forward" size={18} color={c.muted} />
                      </View>
                    </TouchableOpacity>
                  </View>
                );
              }) : (
                <View style={staticStyles.riderReservationsView22}>
                  <IconBox icon="list-outline" tone="gold" size={56} />
                  <Text style={s.empty}>No locker activity has been recorded for your reservations.</Text>
                </View>
              )}
            </View>
          )}
        </View> : null}
      </View>

      <InfoModal visible={startTimeModal} title="Choose Starting Time" onClose={() => setStartTimeModal(false)}>
        {startTimeModal ? (
          <StartingTimeSelector
            value={startTimeDraft}
            onChange={setStartTimeDraft}
            onInputValidityChange={setStartTimeInputValid}
            isTimeAvailable={timeFitsAvailability}
            availabilityHint={startingTimeAvailabilityHint}
            hasAvailableStartTime={hasAvailableStartTime}
            hasValue={startTimeChosen}
          />
        ) : null}
        <View style={[s.row, { justifyContent:'flex-end', marginTop:16 }]}>
          <Btn variant="outline" label="Cancel" onPress={() => setStartTimeModal(false)} />
          <Btn label="Confirm" onPress={startTimeInputValid && validTime(startTimeDraft) && timeFitsAvailability(startTimeDraft) ? confirmStartTime : undefined} />
        </View>
      </InfoModal>
      <InfoModal
        visible={availabilityModalVisible}
        title={`Locker ${sel} availability`}
        onClose={() => setAvailabilityModalVisible(false)}
      >
        <Text style={[s.muted, { marginBottom:12 }]}>{fd(rd)} · Reservations are available from 6:00 AM to 9:00 PM.</Text>
        {selectedSlotWindows.length ? selectedSlotWindows.map(([start, end]) => (
          <View key={`${start}-${end}`} style={[staticStyles.riderLockerAvailabilityWindow, { backgroundColor:c.soft, borderColor:c.line }]}>
            <Ionicons name="time-outline" size={18} color={c.primary} />
            <Text style={{ color:c.text, fontWeight:'700' }}>{clockTime(start)} - {clockTime(end)}</Text>
          </View>
        )) : (
          <Text style={s.muted}>{selectedAvailabilityText}</Text>
        )}
        <Text style={[s.muted, { marginTop:12 }]}>Choose a starting time and duration that fit within an available period.</Text>
        <View style={{ marginTop:16 }}>
          <Btn full label={`Continue with Locker ${sel}`} onPress={() => setAvailabilityModalVisible(false)} />
        </View>
      </InfoModal>
      <InfoModal visible={durationModal} title="Choose Duration" onClose={() => setDurationModal(false)}>
        <DurationSelector
          value={durationDraft}
          onChange={setDurationDraft}
          maxDurationMinutes={maxDurationMinutes}
          availabilityHint={durationAvailabilityHint}
        />
        <View style={[s.row, { justifyContent:'flex-end', marginTop:16 }]}>
          <Btn variant="outline" label="Cancel" onPress={() => setDurationModal(false)} />
          <Btn label="Confirm Duration" onPress={durationDraft.hours * 60 + durationDraft.minutes >= 15 && durationDraft.hours * 60 + durationDraft.minutes <= maxDurationMinutes ? confirmDuration : undefined} />
        </View>
      </InfoModal>
      <InfoModal
        visible={!!historyDetails}
        title={selectedActivity ? 'Locker Activity Details' : 'Reservation Details'}
        onClose={() => setHistoryDetails(null)}
      >
        {selectedActivity ? (
          <View style={staticStyles.riderDetailContent}>
            <View style={[staticStyles.riderDetailHero, { backgroundColor:c.goldBg }]}>
              <View style={[staticStyles.riderDetailHeroIcon, { backgroundColor:c.card }]}><Ionicons name={selectedActivity.act === 'Stored' ? 'arrow-down-circle-outline' : 'arrow-up-circle-outline'} size={26} color={c.gold} /></View>
              <View style={staticStyles.riderDetailHeroCopy}>
                <Text style={dynamicStyles.riderDetailEyebrow({ c })}>LOCKER ACTIVITY</Text>
                <Text style={dynamicStyles.riderDetailHeroTitle({ c })}>{selectedActivity.title || selectedActivity.act}</Text>
              </View>
              <Tag kind="mute" text={selectedActivity.status} />
            </View>
            <View style={[staticStyles.riderDetailSection, { backgroundColor:c.card, borderColor:c.line }]}>
              <Text style={dynamicStyles.riderDetailSectionTitle({ c })}>Activity information</Text>
              <DetailLine c={c} icon="file-tray-stacked-outline" label="Locker" value={`Locker ${selectedActivity.slot}`} />
              <DetailLine c={c} icon="swap-horizontal-outline" label="Action" value={selectedActivity.act} />
              {Number.isFinite(selectedActivity.eventTime) && selectedActivity.eventTime > 0
                ? <DetailLine c={c} icon="time-outline" label="Date and time" value={new Date(selectedActivity.eventTime).toLocaleString()} />
                : null}
            </View>
            {selectedReservation ? (
              <View style={[staticStyles.riderDetailSection, { backgroundColor:c.card, borderColor:c.line }]}>
                <Text style={dynamicStyles.riderDetailSectionTitle({ c })}>Related reservation · #{selectedReservation.id}</Text>
                <DetailLine c={c} icon="calendar-outline" label="Date and time" value={`${fd(selectedReservation.date)}${selectedReservation.time ? ` · ${ft(selectedReservation.time)}` : ''}`} />
                <DetailLine c={c} icon="checkmark-circle-outline" label="Reservation status" value={selectedReservationStatus} />
                <DetailLine c={c} icon="card-outline" label="Payment status" value={selectedPaymentStatus} />
              </View>
            ) : null}
          </View>
        ) : selectedReservation ? (
          <View style={staticStyles.riderDetailContent}>
            <View style={[staticStyles.riderDetailHero, { backgroundColor:c.goldBg }]}>
              <View style={[staticStyles.riderDetailHeroIcon, { backgroundColor:c.card }]}><Ionicons name="calendar-outline" size={25} color={c.gold} /></View>
              <View style={staticStyles.riderDetailHeroCopy}>
                <Text style={dynamicStyles.riderDetailEyebrow({ c })}>RESERVATION</Text>
                <Text style={dynamicStyles.riderDetailHeroTitle({ c })}>#{selectedReservation.id}</Text>
              </View>
              <Tag kind={selectedReservationStatus === 'Cancelled' || selectedReservationStatus === 'Expired' ? 'bad' : selectedReservationStatus === 'Completed' ? 'mute' : 'gold'} text={selectedReservationStatus} />
            </View>
            <View style={[staticStyles.riderDetailSection, { backgroundColor:c.card, borderColor:c.line }]}>
              <Text style={dynamicStyles.riderDetailSectionTitle({ c })}>Booking details</Text>
              <DetailLine c={c} icon="file-tray-stacked-outline" label="Locker" value={`Locker ${selectedReservation.slot}`} />
              {selectedReservation.date ? <DetailLine c={c} icon="calendar-outline" label="Date" value={fd(selectedReservation.date)} /> : null}
              {selectedReservation.time ? <DetailLine c={c} icon="time-outline" label="Starting time" value={ft(selectedReservation.time)} /> : null}
              {selectedReservation.endTime ? <DetailLine c={c} icon="time-outline" label="Ending time" value={ft(selectedReservation.endTime)} /> : null}
              {selectedReservation.durationMinutes != null ? <DetailLine c={c} icon="hourglass-outline" label="Duration" value={`${selectedReservation.wholeDay ? 'Whole Day · ' : ''}${durationLabel(selectedReservation.durationMinutes)}`} /> : null}
            </View>
            <View style={[staticStyles.riderDetailSection, { backgroundColor:c.card, borderColor:c.line }]}>
              <Text style={dynamicStyles.riderDetailSectionTitle({ c })}>Payment and access</Text>
              <DetailLine c={c} icon="card-outline" label="Payment status" value={selectedPaymentStatus} />
              {selectedReservation.totalPrice != null ? <DetailLine c={c} icon="cash-outline" label="Total payment" value={`PHP ${Number(selectedReservation.totalPrice).toFixed(2)}`} /> : null}
              <DetailLine c={c} icon="shield-checkmark-outline" label="Helmet stored" value={selectedReservation.stored ? 'Yes' : 'No'} />
              <DetailLine c={c} icon="qr-code-outline" label="QR code" value={selectedQrAvailable ? 'Available' : 'Not available'} />
              {selectedPayment?.rejectionReason ? <View style={[staticStyles.riderDetailNotice, { backgroundColor:c.badBg }]}><Ionicons name="alert-circle-outline" size={18} color={c.bad} /><Text style={{ color:c.bad, flex:1, fontWeight:'600' }}>{selectedPayment.rejectionReason}</Text></View> : null}
            </View>
          </View>
        ) : null}
      </InfoModal>
      <InfoModal visible={!!extensionFor} title={extensionWindow.maxMinutes < 15 ? 'Extension unavailable' : isLateRetrievalExtension ? 'Late retrieval extension' : 'Extend reservation time'} onClose={() => extensionBusy ? null : setExtensionFor(null)}>
        <Text style={[s.cardSub, staticStyles.cabinetScannerText3]}>
          {isLateRetrievalExtension
            ? 'Your helmet is still in the locker after the 10-minute grace period. The additional payment is calculated from the time passed after the grace period. Finance must approve the payment before you can retrieve your helmet.'
            : 'Select an additional duration. Finance must approve the payment before the expiration time changes.'}
        </Text>
        {extensionWindow.maxMinutes < 15 ? (
          <View style={[staticStyles.riderDetailNotice, { backgroundColor:c.badBg, borderColor:c.bad, borderWidth:1, marginBottom:12 }]}>
            <Ionicons name="alert-circle-outline" size={21} color={c.bad} />
            <View style={{ flex:1, gap:4 }}>
              <Text style={{ color:c.bad, fontWeight:'800' }}>You cannot extend this reservation</Text>
              <Text style={{ color:c.text }}>{extensionAvailabilityMessage}</Text>
            </View>
          </View>
        ) : (
          <View style={[staticStyles.riderLockerAvailabilityWindow, { backgroundColor:c.soft, borderColor:c.line, marginBottom:12 }]}>
            <Ionicons name="calendar-outline" size={18} color={c.primary} />
            <Text style={[s.muted, { flex:1 }]}>{extensionAvailabilityMessage}</Text>
          </View>
        )}
        {isLateRetrievalExtension ? (
          <View style={[staticStyles.riderPaymentAmountCard, { backgroundColor:c.soft, borderColor:c.line, marginBottom:12 }]}>
            <View>
              <Text style={dynamicStyles.riderPaymentLabel({ c })}>LATE DURATION</Text>
              <Text style={dynamicStyles.riderPaymentAmount({ c })}>{extensionDurationLabel}</Text>
              <Text style={s.muted}>Billed in 15-minute increments from time passed after the 10-minute grace period.</Text>
            </View>
            <Ionicons name="time-outline" size={23} color={c.gold} />
          </View>
        ) : extensionOptions.length ? (
          <View style={{ flexDirection:'row', flexWrap:'wrap', gap:8, marginBottom:12 }}>
            {extensionOptions.map((minutes) => (
              <TouchableOpacity key={minutes} onPress={() => {
                setExtensionMinutes(minutes);
                setExtensionReceipt('');
                setExtensionReceiptFile(null);
                setExtensionError('');
              }}
                style={{ width:'30%', minHeight:44, alignItems:'center', justifyContent:'center', borderRadius:10, borderWidth:1,
                  borderColor:extensionMinutes === minutes ? c.gold : c.line, backgroundColor:extensionMinutes === minutes ? c.goldBg : c.card }}>
                <Text style={{ color:extensionMinutes === minutes ? c.gold : c.text, fontWeight:'700' }}>{minutes < 60 ? `${minutes} min` : `${minutes/60} hour${minutes === 60 ? '' : 's'}`}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
        {!extensionCanFit && extensionWindow.maxMinutes >= 15 ? <Text style={[s.err, { marginBottom:12 }]}>{extensionUnavailableMessage}</Text> : null}
        {extensionCanFit ? (
          <>
            <Text style={s.cardTitle}>Additional duration: {extensionDurationLabel}</Text>
            <Text style={s.cardSub}>Additional fee: PHP {extensionFee.toFixed(2)}</Text>
            <PaymentQrCard amount={extensionFee} />
            <Btn variant="outline" icon="image-outline" label={extensionReceipt ? 'Replace receipt image' : 'Upload receipt image'} onPress={pickExtensionReceipt} />
            {extensionReceipt ? (
              <View style={[staticStyles.riderPaymentReceiptPreview, { backgroundColor:c.soft, borderColor:c.line }]}>
                <Image source={{ uri: extensionReceipt }} style={staticStyles.riderPaymentReceiptImage} />
                <View style={staticStyles.riderPaymentReceiptCopy}>
                  <Text style={{ color:c.text, fontWeight:'700' }}>Receipt selected</Text>
                  <Text style={s.muted}>Ready to submit for Finance review</Text>
                </View>
              </View>
            ) : null}
            {extensionError ? <Text style={[s.err, staticStyles.cabinetScannerView12]}>{extensionError}</Text> : null}
            <View style={staticStyles.riderReservationsView7}><Btn full label={extensionBusy ? 'Submitting…' : 'Submit extension payment'} onPress={extensionBusy ? undefined : submitExtension} /></View>
          </>
        ) : null}
      </InfoModal>
      <InfoModal visible={!!payFor} title="Submit reservation payment" onClose={() => paymentBusy ? null : setPayFor(null)}>
        <View style={staticStyles.riderPaymentForm}>
          <View style={[staticStyles.riderPaymentAmountCard, { backgroundColor:c.soft, borderColor:c.line }]}>
            <View><Text style={dynamicStyles.riderPaymentLabel({ c })}>AMOUNT DUE</Text><Text style={dynamicStyles.riderPaymentAmount({ c })}>{PAYMENT_CURRENCY} {Number(payAmount).toFixed(2)}</Text></View>
            <Ionicons name="receipt-outline" size={23} color={c.gold} />
          </View>
          <Text style={[s.muted, staticStyles.riderPaymentInstruction]}>Upload your payment receipt. Finance will verify it before your QR code is available.</Text>
          <PaymentQrCard amount={payAmount} />
          <View style={staticStyles.riderPaymentReceiptSection}>
            <View style={staticStyles.riderPaymentReceiptHeading}>
              <Text style={s.cardTitle}>Payment receipt</Text>
              <Text style={dynamicStyles.riderPaymentRequired({ c })}>Required</Text>
            </View>
            <Btn full variant="outline" icon="image-outline" label={receipt ? 'Replace receipt image' : 'Upload receipt image'} onPress={pickReceipt} />
            {receipt ? (
              <View style={[staticStyles.riderPaymentReceiptPreview, { backgroundColor:c.soft, borderColor:c.line }]}>
                <Image source={{ uri: receipt }} style={staticStyles.riderPaymentReceiptImage} />
                <View style={staticStyles.riderPaymentReceiptCopy}>
                  <Text style={{ color:c.text, fontWeight:'700' }}>Receipt selected</Text>
                  <Text style={s.muted}>Ready to submit for review</Text>
                </View>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Remove receipt" onPress={() => { setReceipt(''); setReceiptFile(null); setPaymentError(''); }} style={staticStyles.riderPaymentRemoveReceipt}>
                  <Ionicons name="trash-outline" size={18} color={c.bad} />
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
          {paymentError ? <Text style={[s.err, staticStyles.cabinetScannerView12]}>{paymentError}</Text> : null}
          <View style={staticStyles.riderReservationsView7}><Btn full icon="checkmark-circle-outline" label={paymentBusy ? 'Submitting…' : 'Submit payment'} onPress={paymentBusy ? undefined : handleSubmitPayment} /></View>
        </View>
      </InfoModal>
    </Layout>
  );
}

export default Reservations;
