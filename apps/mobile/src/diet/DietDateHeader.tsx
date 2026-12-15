import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  DateSelectionSheet,
  type DateSelectionRequest,
} from '../dateSelection/DateSelectionSheet';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { addDays, formatDayHeading, weekOf } from './dietFormat';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/**
 * Date navigation on the 식단 home (DESIGN_SPEC area 2): previous and next day, the
 * heading that opens the shared month sheet, "오늘로" when away from today, and a
 * Monday-to-Sunday strip with a dot on days that have meals. Future days cannot be chosen.
 */
export function DietDateHeader({
  date,
  today,
  datesWithMeals,
  onChange,
}: {
  readonly date: string;
  readonly today: string;
  readonly datesWithMeals: readonly string[];
  readonly onChange: (date: string) => void;
}) {
  const [request, setRequest] = useState<DateSelectionRequest>({ id: 0, date });
  const pending = useRef(false);
  const heading = formatDayHeading(date);
  const marked = new Set(datesWithMeals);
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  // Native may report either size first. Use both current sizes and the current date.
  useEffect(() => {
    if (viewportWidth <= 0 || contentWidth <= 0) return;
    const days = weekOf(date);
    const index = days.indexOf(date);
    if (index < 0) return;
    const stride = (contentWidth + appSpacing.xs) / days.length;
    const center = (index + 0.5) * stride - appSpacing.xs / 2;
    const end = Math.max(0, contentWidth - viewportWidth);
    strip.current?.scrollTo({
      x: Math.max(0, Math.min(end, center - viewportWidth / 2)),
      animated: false,
    });
  }, [date, viewportWidth, contentWidth]);
  return (
    <View style={styles.container} testID="diet-date-header">
      <View style={styles.row}>
        <AppButton
          accessibilityLabel={t('diet.date.previous')}
          onPress={() => onChange(addDays(date, -1))}
          size="compact"
          testID="diet-date-previous"
          title="‹"
          variant="text"
        />
        <Pressable
          accessibilityHint={t('diet.date.choose')}
          accessibilityRole="button"
          onPress={() => {
            pending.current = true;
            setRequest(previous => ({
              id: previous.id + 1,
              date,
              maximum: today,
              title: t('diet.date.choose'),
            }));
          }}
          style={styles.heading}
          testID="diet-date-heading"
        >
          <Text style={styles.headingText}>
            {date === today
              ? t('diet.date.todayLabel', { date: heading })
              : heading}
          </Text>
        </Pressable>
        <AppButton
          accessibilityLabel={t('diet.date.next')}
          disabled={date >= today}
          onPress={() => onChange(addDays(date, 1))}
          size="compact"
          testID="diet-date-next"
          title="›"
          variant="text"
        />
      </View>
      {date !== today ? (
        <AppButton
          onPress={() => onChange(today)}
          size="compact"
          testID="diet-date-today"
          title={t('diet.date.today')}
          variant="secondary"
        />
      ) : null}
      {/* Seven 44pt days do not fit a 320pt phone beside the rail; the strip then scrolls. */}
      <ScrollView
        contentContainerStyle={styles.week}
        horizontal
        onContentSizeChange={setContentWidth}
        onLayout={event => setViewportWidth(event.nativeEvent.layout.width)}
        ref={strip}
        showsHorizontalScrollIndicator={false}
        testID="diet-week-strip"
      >
        {weekOf(date).map(day => {
          const selected = day === date;
          const future = day > today;
          const label = formatDayHeading(day);
          return (
            <Pressable
              accessibilityLabel={
                marked.has(day)
                  ? t('diet.week.dayWithMeals', { date: label })
                  : label
              }
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: future }}
              disabled={future}
              key={day}
              onPress={() => onChange(day)}
              style={[styles.day, selected && styles.daySelected]}
              testID={`diet-week-day-${day}`}
            >
              <Text style={[styles.dayText, future && styles.dayFuture]}>
                {Number(day.slice(8))}
              </Text>
              <View style={[styles.dot, marked.has(day) && styles.dotOn]} />
            </Pressable>
          );
        })}
      </ScrollView>
      <DateSelectionSheet
        onResult={result => {
          const accepts = pending.current;
          pending.current = false;
          if (accepts && result.date) onChange(result.date);
        }}
        request={request}
        testID="diet-date-sheet-anchor"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: appSpacing.md },
  row: { alignItems: 'center', flexDirection: 'row', gap: appSpacing.xs },
  heading: { flex: 1, minHeight: 44, justifyContent: 'center' },
  headingText: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '600',
    textAlign: 'center',
  },
  week: { flexDirection: 'row', flexGrow: 1, gap: appSpacing.xs },
  day: {
    alignItems: 'center',
    borderRadius: appRadii.md,
    flexBasis: 0,
    flexGrow: 1,
    minWidth: 44,
    gap: appSpacing.xs,
    justifyContent: 'center',
    minHeight: 52,
  },
  daySelected: {
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
  },
  dayText: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontVariant: ['tabular-nums'],
  },
  dayFuture: { color: appColors.secondary },
  dot: { borderRadius: appRadii.full, height: 6, width: 6 },
  dotOn: { backgroundColor: appColors.primary },
});
