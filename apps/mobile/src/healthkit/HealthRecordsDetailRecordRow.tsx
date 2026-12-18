import { formatLocaleDate, formatLocaleTime } from '../i18n/dateDisplay';
import { formatHealthMeasurementAmount } from '../i18n/healthMeasurementDisplay';
import { workoutActivityLabel } from './workoutPresentation';
import { WorkoutHeartRateAction } from './WorkoutHeartRateAction';
import { importedWorkoutUUID } from './workoutHeartRate';
import { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import type { HealthObservation } from '@orot/domain';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { formatRecordedAt } from '../recording/formatRecordedAt';
import { bloodPressureComponent } from './bloodPressure/readingPairs';
import type { HealthRecordsDetailRow } from './healthRecordsDetailModel';
import {
  displayedQuantity,
  displayRecordValue,
  hasUnavailableSourceValue,
  provenanceLabel,
} from './healthRecordsDetailPresentation';
import {
  classifyHealthObservation,
  healthRecordCategoryTitle,
} from './healthRecordsLibraryModel';
import { styles } from './HealthRecordsDetailRecordRow.styles';

const PRESSURE_ROW_MINIMUM_WIDTH = 360;

/** Keeps paired pressure components together and labels unavailable source details. */
export function HealthRecordsDetailRecordRow({
  index,
  row,
}: {
  readonly index: number;
  readonly row: HealthRecordsDetailRow;
}) {
  const { width, fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  // Three date/value columns need a minimum width; the window can be wider than a Duo panel.
  const compact =
    fontScale > 1.3 ||
    (measuredWidth ?? Math.max(0, width - 40)) < PRESSURE_ROW_MINIMUM_WIDTH;
  if (row.kind === 'blood_pressure') {
    const { systolic, diastolic } = row.reading;
    const present = [systolic, diastolic].filter(Boolean);
    return (
      <View
        onLayout={event => {
          const nextWidth = event.nativeEvent.layout.width;
          setMeasuredWidth(previous =>
            previous === nextWidth ? previous : nextWidth,
          );
        }}
        style={styles.record}
        testID={'health-record-row-' + index}
      >
        {present.length === 1 ? (
          <Text style={styles.partial}>
            {t('healthRecords.incompleteBloodPressure')}
          </Text>
        ) : null}
        <View
          style={[styles.pressureColumns, compact && styles.compactColumns]}
          testID={'health-record-row-' + index + '-columns'}
        >
          <View
            style={[styles.dateColumn, compact && styles.compactDate]}
            accessible
            accessibilityLabel={formatRecordedAt(row.reading.effectiveAt)}
            testID={'health-record-row-' + index + '-time'}
          >
            <Text style={styles.dateTitle}>
              {formatLocaleDate(new Date(row.reading.effectiveAt), 'ko-KR', {
                year: 'numeric',
                month: 'numeric',
                day: 'numeric',
              })}
            </Text>
            <Text style={styles.date}>
              {formatLocaleTime(new Date(row.reading.effectiveAt), 'ko-KR', {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </Text>
          </View>
          {systolic ? (
            <ValueLine compact={compact} index={index} observation={systolic} />
          ) : null}
          {diastolic ? (
            <ValueLine
              compact={compact}
              index={index}
              observation={diastolic}
            />
          ) : null}
        </View>
      </View>
    );
  }
  const category = classifyHealthObservation(row.observation);
  const sourceValueUnavailable = hasUnavailableSourceValue(row.observation);
  const workoutId = importedWorkoutUUID(row.observation);
  return (
    <View style={styles.record} testID={'health-record-row-' + index}>
      <Text
        style={styles.concept}
        testID={'health-record-row-' + index + '-concept'}
      >
        {category === 'workouts'
          ? workoutActivityLabel(row.observation)
          : healthRecordCategoryTitle(category)}
      </Text>
      <Text
        style={styles.detailValue}
        testID={'health-record-row-' + index + '-value'}
      >
        {displayRecordValue(row.observation)}
      </Text>
      <Text style={styles.date} testID={'health-record-row-' + index + '-time'}>
        {formatRecordedAt(row.observation.effectiveAt)}
      </Text>
      <Text
        style={styles.source}
        testID={'health-record-row-' + index + '-source'}
      >
        {provenanceLabel(row.observation)}
      </Text>
      {workoutId ? (
        <WorkoutHeartRateAction
          key={row.observation.id}
          recordId={row.observation.id}
          workoutId={workoutId}
        />
      ) : null}
      {sourceValueUnavailable ? (
        <Text
          style={styles.sourceNote}
          testID={'health-record-row-' + index + '-source-value'}
        >
          {t('healthRecords.sourceValueUnavailable')}
        </Text>
      ) : null}
    </View>
  );
}

function ValueLine({
  compact,
  index,
  observation,
}: {
  readonly compact: boolean;
  readonly index: number;
  readonly observation: HealthObservation;
}) {
  const systolic = bloodPressureComponent(observation.concept) === 'systolic';
  const label = systolic
    ? t('healthkit.bloodPressure.component.systolic')
    : t('healthkit.bloodPressure.component.diastolic');
  const quantity = displayedQuantity(observation);
  const value = displayRecordValue(observation);
  const amount = quantity && formatHealthMeasurementAmount(quantity.amount);
  const valueTestID =
    'health-record-row-' + index + (systolic ? '-systolic' : '-diastolic');
  const sourceValueUnavailable = hasUnavailableSourceValue(observation);

  return (
    <View
      style={[styles.pressureValue, compact && styles.compactPressureValue]}
    >
      <View
        accessible
        accessibilityLabel={label + ' ' + value}
        style={styles.pressureValueCopy}
        testID={valueTestID}
      >
        <Text style={styles.date}>{label}</Text>
        <Text style={styles.amount}>
          {amount ?? value}
          {quantity ? (
            <Text style={styles.unit}>{' ' + quantity.unit}</Text>
          ) : null}
        </Text>
      </View>
      <Text style={styles.source} testID={valueTestID + '-source'}>
        {provenanceLabel(observation)}
      </Text>
      {sourceValueUnavailable ? (
        <Text style={styles.sourceNote} testID={valueTestID + '-source-value'}>
          {t('healthRecords.sourceValueUnavailable')}
        </Text>
      ) : null}
    </View>
  );
}
