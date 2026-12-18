import { render, screen } from '@testing-library/react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';

import {
  syntheticHealthMeasurement,
  syntheticMeasurementTime as at,
  syntheticWorkoutDuration as duration,
} from '../testSupport/healthMeasurementSourceFixture';
const reference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'display-source',
  sourceRevision: 'display-revision',
  evidenceId: 'display-evidence',
  evidenceRevision: 'display-evidence-revision',
  locator: { kind: 'local-evidence', token: 'e1' },
  effectiveTime: at,
  reviewState: 'reviewed',
};

test.each([
  [false, duration, '1시간 14분'],
  [true, duration, '1시간 14분'],
  [false, 0.24, '0.24분'],
  [true, 0.24, '0.24분'],
] as const)(
  'source screen displays the workout label and duration (saved conversation: %s, %s min)',
  async (cold, amount, displayed) => {
    const document = syntheticHealthMeasurement(
      'workout_duration',
      amount,
      'min',
    );
    const readSource = jest.fn(async () => ({
      status: 'available' as const,
      document,
    }));
    const readColdSource = jest.fn(readSource.getMockImplementation());
    await render(
      <EvidenceSourceDetailScreen
        reference={reference}
        sourceOwner={
          cold
            ? {
                sessionId: 'synthetic-session',
                sessionVersion: 0,
                requestId: 'synthetic-request',
                operationRunId: 'synthetic-run',
              }
            : undefined
        }
        readSource={readSource}
        readColdSource={readColdSource}
        onBack={jest.fn()}
      />,
    );
    expect(await screen.findByText(displayed)).toBeVisible();
    expect(screen.getByText('기록된 운동 시간')).toBeVisible();
    expect(screen.queryByText('workout_duration')).toBeNull();
    expect(screen.queryByText(`${amount} min`)).toBeNull();
    expect(cold ? readColdSource : readSource).toHaveBeenCalledTimes(1);
    expect(cold ? readSource : readColdSource).not.toHaveBeenCalled();
  },
);
