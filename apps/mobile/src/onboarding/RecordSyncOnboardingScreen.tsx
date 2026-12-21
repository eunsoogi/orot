import { useState } from 'react';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { RecordSyncOnboardingVariant } from './firstRunOnboardingPlan';
import { RecordSyncProgressView } from './RecordSyncProgressView';
import { RecordSyncSelectView } from './RecordSyncSelectView';
import {
  useRecordSyncRun,
  type RecordSyncScreenPort,
} from './useRecordSyncRun';

/**
 * Record Sync onboarding step: lets the person choose Health app categories
 * and/or Calendar events, asks OS permissions sequentially, and displays real
 * initial sync progress before entering the app.
 */
export function RecordSyncOnboardingScreen({
  port,
  features,
  initialSelection,
  variant = 'healthOnly',
  step,
  totalSteps,
  onDone,
}: {
  readonly port: RecordSyncScreenPort;
  readonly features: readonly HealthKitAutoSyncFeature[];
  readonly initialSelection: readonly HealthKitAutoSyncFeature[];
  readonly variant?: RecordSyncOnboardingVariant;
  readonly step: number;
  readonly totalSteps: number;
  readonly onDone: () => void;
}) {
  const [selectedHealth, setSelectedHealth] = useState(
    () =>
      new Set(features.filter(feature => initialSelection.includes(feature))),
  );
  const [calendarSelected, setCalendarSelected] = useState(true);
  const { selectPhase, selectError, progress, enable, retry, later, enterApp } =
    useRecordSyncRun({ port, variant, onDone });

  if (progress) {
    return (
      <RecordSyncProgressView
        progress={progress}
        step={step}
        totalSteps={totalSteps}
        onEnterApp={enterApp}
        onRetry={retry}
      />
    );
  }

  return (
    <RecordSyncSelectView
      variant={variant}
      features={features}
      selectedHealth={selectedHealth}
      calendarSelected={calendarSelected}
      onToggleHealth={feature =>
        setSelectedHealth(previous => {
          const next = new Set(previous);
          if (!next.delete(feature)) next.add(feature);
          return next;
        })
      }
      onToggleCalendar={() => setCalendarSelected(previous => !previous)}
      phase={selectPhase}
      error={selectError}
      step={step}
      totalSteps={totalSteps}
      onEnable={() => {
        const chosenHealth =
          variant === 'calendarOnly'
            ? []
            : features.filter(feature => selectedHealth.has(feature));
        const wantsCalendar =
          variant === 'calendarOnly' ||
          (variant === 'combined' && calendarSelected);
        enable(chosenHealth, wantsCalendar).catch(() => {});
      }}
      onLater={later}
    />
  );
}
