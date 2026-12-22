import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  DateSelectionSheet,
  type DateSelectionRequest,
} from '../dateSelection/DateSelectionSheet';
import { formatDate, t } from '../i18n';
import { deviceTimeZone } from '../i18n/civilTime';
import { AppButton } from '../layout/AppButton';
import { appColors } from '../layout/appColors';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { SectionGlassSelector } from '../layout/SectionGlassSelector';
import { NavigationEdgeMenuScrollView } from '../navigation/NavigationEdgeMenuScrollView';
import {
  healthRecordRangePresets,
  localToday,
  type AppliedHealthRecordRange,
  type HealthRecordRange,
} from './healthRecordRange';

const choices = [...healthRecordRangePresets, 'custom'] as const;

/** Civil dates have no zone; format them in the one that cannot shift the day. */
const civilDate = (date: string) =>
  formatDate(new Date(date + 'T00:00:00Z'), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** Presets, custom days, and the dates that the visible list really uses. */
export function HealthRecordRangeControls({
  range,
  applied,
  onChange,
}: {
  readonly range: HealthRecordRange;
  readonly applied?: AppliedHealthRecordRange;
  readonly onChange: (range: HealthRecordRange) => void;
}) {
  const today = localToday(new Date(), deviceTimeZone());
  const [request, setRequest] = useState<DateSelectionRequest>({
    id: 0,
    date: today,
  });
  // The sheet can repeat a result; only the day that was asked for may change.
  const pending = useRef<'from' | 'to' | undefined>(undefined);
  const custom = range.kind === 'custom' ? range : undefined;
  const pick = (edge: 'from' | 'to', date: string) => {
    pending.current = edge;
    setRequest(previous => ({
      id: previous.id + 1,
      date,
      minimum: '1900-01-01',
      maximum: today,
      title: t(`ragConversation.health.${edge}`),
    }));
  };
  return (
    <>
      <NavigationEdgeMenuScrollView
        contentContainerStyle={styles.selector}
        rightBleed={0}
        touchClearance={0}
        showsHorizontalScrollIndicator={false}
        testID="health-record-range-filter"
      >
        <SectionGlassSelector
          options={choices.map(id => ({
            id,
            title: t(`ragConversation.health.${id}`),
          }))}
          selected={range.kind}
          onSelect={kind =>
            onChange(
              kind === 'custom'
                ? // Start from the dates on screen, so nothing jumps.
                  (custom ?? {
                    kind,
                    from: applied?.from ?? today,
                    to: applied?.to ?? today,
                  })
                : { kind },
            )
          }
          optionTestID={id => 'health-record-range-' + id}
          glassTestID="health-record-range-glass"
          layout="intrinsic"
          role="button"
        />
      </NavigationEdgeMenuScrollView>
      {custom ? (
        <View style={styles.dates}>
          {(['from', 'to'] as const).map(edge => (
            <AppButton
              key={edge}
              title={t('ragConversation.health.dateValue', {
                label: t(`ragConversation.health.${edge}`),
                date: civilDate(custom[edge]),
              })}
              onPress={() => pick(edge, custom[edge])}
              size="compact"
              testID={'health-record-range-' + edge}
              variant="secondary"
            />
          ))}
        </View>
      ) : null}
      {applied ? (
        <AppText
          accessibilityLiveRegion="polite"
          style={styles.applied}
          testID="health-record-applied-range"
        >
          {applied.from && applied.to
            ? t('ragConversation.health.applied', {
                from: civilDate(applied.from),
                to: civilDate(applied.to),
              })
            : t('ragConversation.health.appliedAll')}
        </AppText>
      ) : (
        <AppText accessibilityRole="alert" style={styles.applied}>
          {t('ragConversation.health.invalidRange')}
        </AppText>
      )}
      <DateSelectionSheet
        onResult={({ date }) => {
          const edge = pending.current;
          pending.current = undefined;
          if (edge && date && custom) onChange({ ...custom, [edge]: date });
        }}
        request={request}
        testID="health-record-date-sheet-anchor"
      />
    </>
  );
}

const styles = StyleSheet.create({
  selector: { paddingVertical: appSpacing.micro },
  dates: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  applied: { ...appTypography.footnote, color: appColors.secondary },
});
