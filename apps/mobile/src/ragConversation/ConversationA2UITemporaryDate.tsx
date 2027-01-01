import { AppDateTimePicker } from '../dateSelection/AppDateTimePicker';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import {
  DateSelectionSheet,
  type DateSelectionRequest,
  type DateSelectionResult,
} from '../dateSelection/DateSelectionSheet';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { AppText } from '../layout/AppText';
import { canonicalConversationDraftDate } from './canonicalConversationDraftDate';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

/** Bubble-local drafts have no access to calendars or model requests. */
export function ConversationA2UITemporaryDate(
  props: { readonly label: string; readonly current: () => boolean } & (
    | { readonly mode?: 'date'; readonly min: string; readonly max: string }
    | { readonly mode: 'time' }
  ),
) {
  return props.mode === 'time' ? (
    <TemporaryTime label={props.label} current={props.current} />
  ) : (
    <TemporaryDate
      label={props.label}
      current={props.current}
      min={props.min}
      max={props.max}
    />
  );
}

/**
 * Date-only drafts use the shared date-selection sheet. The sheet opens on the
 * draft or, when blank, on `min`; it only allows `min` through `max`, and Done
 * is the local confirmation. Cancel, drag dismissal, a retired owner or a stale
 * sheet leave the draft unchanged.
 */
function TemporaryDate({
  label,
  current,
  min,
  max,
}: {
  readonly label: string;
  readonly current: () => boolean;
  readonly min: string;
  readonly max: string;
}) {
  const [value, setValue] = useState<string>();
  const [request, setRequest] = useState<DateSelectionRequest>({
    id: 0,
    date: '',
  });
  const [open, setOpen] = useState(false);
  const pending = useRef<number | undefined>(undefined);
  const shown = value ?? t('ragConversation.a2ui.chooseDate');
  const complete = (result: DateSelectionResult) => {
    const opened = pending.current;
    pending.current = undefined;
    setOpen(false);
    // Only the sheet opened by this still-current surface may write its draft.
    if (opened === undefined || !current()) return;
    const day = canonicalConversationDraftDate(result.date);
    if (day !== undefined && day >= min && day <= max) setValue(day);
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + ', ' + shown}
        accessibilityState={{ expanded: open }}
        style={styles.opener}
        onPress={() => {
          if (!current() || pending.current !== undefined) return;
          const id = request.id + 1;
          pending.current = id;
          setOpen(true);
          setRequest({
            id,
            date: value ?? '',
            initial: min,
            minimum: min,
            maximum: max,
            title: label,
          });
        }}
        testID="conversation-a2ui-local-date-opener"
      >
        <AppText allowFontScaling>{shown}</AppText>
      </Pressable>
      <DateSelectionSheet request={request} onResult={complete} />
    </>
  );
}

/**
 * Time-only drafts are not monthly calendars; they keep the inline wheel and an
 * explicit confirmation. UTC is only an internal anchor for the picker. The
 * accepted time is a floating HH:mm value, never a date, offset, or instant.
 */
function TemporaryTime({
  label,
  current,
}: {
  readonly label: string;
  readonly current: () => boolean;
}) {
  const [value, setValue] = useState<string>();
  const [picker, setPicker] = useState<number>();
  const [preview, setPreview] = useState<string>();
  const generation = useRef(0);
  const currentPicker = () =>
    current() && picker !== undefined && generation.current === picker;
  const close = () => {
    generation.current += 1;
    setPicker(undefined);
    setPreview(undefined);
  };
  const shown = value ?? t('ragConversation.a2ui.chooseTime');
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
            setPreview(value ?? '00:00');
            setPicker(++generation.current);
          }
        }}
      >
        <AppText allowFontScaling>{shown}</AppText>
      </Pressable>
      {picker !== undefined && preview ? (
        <>
          <AppDateTimePicker
            testID="conversation-a2ui-local-time-picker"
            accessibilityLabel={label}
            display="spinner"
            mode="time"
            timeZoneName="UTC"
            value={new Date('2000-01-01T' + preview + ':00.000Z')}
            onValueChange={selected => {
              if (
                !currentPicker() ||
                !(selected instanceof Date) ||
                !Number.isFinite(selected.getTime())
              )
                return;
              const two = (part: number) => String(part).padStart(2, '0');
              setPreview(
                two(selected.getUTCHours()) +
                  ':' +
                  two(selected.getUTCMinutes()),
              );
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
              setValue(preview);
              close();
            }}
          >
            <AppText allowFontScaling>
              {t('ragConversation.a2ui.confirmTime')}
            </AppText>
          </Pressable>
        </>
      ) : null}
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
