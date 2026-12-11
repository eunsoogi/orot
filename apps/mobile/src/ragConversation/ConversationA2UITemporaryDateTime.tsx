import DateTimePicker from '@react-native-community/datetimepicker';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import {
  DateSelectionSheet,
  type DateSelectionRequest,
  type DateSelectionResult,
} from '../dateSelection/DateSelectionSheet';
import { appLocaleTag, formatDate, t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

type Props = Readonly<{
  label: string;
  min?: number;
  max?: number;
  current: () => boolean;
}>;

const two = (part: number) => String(part).padStart(2, '0');

/** The device-local civil day of an instant, as `YYYY-MM-DD`. */
export function localDayOf(instant: number): string {
  const date = new Date(instant);
  return (
    String(date.getFullYear()).padStart(4, '0') +
    '-' +
    two(date.getMonth() + 1) +
    '-' +
    two(date.getDate())
  );
}

/**
 * Moves an instant to another device-local civil day while keeping its local
 * wall-clock time. `setFullYear` avoids the two-digit-year rule of `new Date`.
 */
export function withLocalDay(instant: number, day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  const next = new Date(instant);
  next.setFullYear(year ?? NaN, (month ?? NaN) - 1, date ?? NaN);
  return next.getTime();
}

/**
 * Only the current mounted surface can confirm its own native selection.
 *
 * The date part uses the shared date-selection sheet; the time part keeps the
 * inline wheel. Both edit one device-local draft instant that always stays in
 * `min`..`max`, and only the explicit confirmation button stores it. Choosing a
 * day whose kept time falls outside the bounds moves the draft to the nearest
 * bound instead of leaving the range.
 */
export function ConversationA2UITemporaryDateTime({
  label,
  min,
  max,
  current,
}: Props) {
  const [value, setValue] = useState<string>();
  const [picker, setPicker] = useState<number>();
  const [preview, setPreview] = useState<number>();
  const [request, setRequest] = useState<DateSelectionRequest>({
    id: 0,
    date: '',
  });
  const sheet = useRef<number | undefined>(undefined);
  const generation = useRef(0);
  const shown = value
    ? new Date(value).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : t('ragConversation.a2ui.chooseDateTime');
  const currentPicker = () =>
    current() && picker !== undefined && generation.current === picker;
  const close = () => {
    generation.current += 1;
    setPicker(undefined);
    setPreview(undefined);
  };
  const clamp = (instant: number) =>
    Math.min(max ?? Infinity, Math.max(min ?? -Infinity, instant));
  const completeDate = (result: DateSelectionResult) => {
    const opened = sheet.current;
    sheet.current = undefined;
    // A sheet that outlived its picker, owner or draft must not edit a newer one.
    if (
      opened === undefined ||
      opened !== generation.current ||
      !currentPicker() ||
      preview === undefined ||
      !result.date
    )
      return;
    const next = withLocalDay(preview, result.date);
    if (Number.isFinite(next)) setPreview(clamp(next));
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + ', ' + shown}
        accessibilityState={{ expanded: picker !== undefined }}
        style={styles.opener}
        onPress={() => {
          if (!current()) return;
          if (picker !== undefined) close();
          else {
            const base = value
              ? Date.parse(value)
              : Math.floor(Date.now() / 60_000) * 60_000;
            setPreview(clamp(base));
            setPicker(++generation.current);
          }
        }}
      >
        <AppText allowFontScaling>{shown}</AppText>
      </Pressable>
      {picker !== undefined && preview !== undefined ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              label +
              ', ' +
              formatDate(new Date(preview), { dateStyle: 'full' })
            }
            style={styles.opener}
            onPress={() => {
              if (!currentPicker() || sheet.current !== undefined) return;
              sheet.current = generation.current;
              const day = localDayOf(preview);
              setRequest(previous => ({
                id: previous.id + 1,
                date: '',
                initial: day,
                minimum: min === undefined ? undefined : localDayOf(min),
                maximum: max === undefined ? undefined : localDayOf(max),
                title: label,
              }));
            }}
            testID="conversation-a2ui-local-datetime-date"
          >
            <AppText allowFontScaling>
              {formatDate(new Date(preview), { dateStyle: 'medium' })}
            </AppText>
          </Pressable>
          <DateTimePicker
            testID="conversation-a2ui-local-datetime-time-picker"
            accessibilityLabel={label}
            display="spinner"
            mode="time"
            locale={appLocaleTag()}
            minimumDate={min === undefined ? undefined : new Date(min)}
            maximumDate={max === undefined ? undefined : new Date(max)}
            value={new Date(preview)}
            onValueChange={(_, selected) => {
              if (!currentPicker() || !(selected instanceof Date)) return;
              const next = selected.getTime();
              if (
                !Number.isFinite(next) ||
                (min !== undefined && next < min) ||
                (max !== undefined && next > max)
              )
                return;
              setPreview(next);
            }}
            onDismiss={() => {
              if (currentPicker()) close();
            }}
          />
          <Pressable
            accessibilityRole="button"
            style={styles.opener}
            onPress={() => {
              if (!currentPicker()) return;
              setValue(new Date(preview).toISOString());
              close();
            }}
          >
            <AppText allowFontScaling>
              {t('ragConversation.a2ui.confirmDateTime')}
            </AppText>
          </Pressable>
        </>
      ) : null}
      <DateSelectionSheet request={request} onResult={completeDate} />
    </>
  );
}
const styles = StyleSheet.create({
  opener: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: appSpacing.md,
    borderRadius: appRadii.full,
    backgroundColor: appColors.primarySoft,
  },
});
