import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import {
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { conversationIntentRequests } from '../conversationIntent';
import { createConversationHealthSummary } from '../conversationHealthSummary';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { sendExplicitHealthSummaryQuickPrompt } from '../../../ragConversation/entryIntentSender';
import { selectConversationChoice } from '../../../ragConversation/selectConversationChoice';
import type { runHealthSummaryGeneration } from './healthSummaryGenerationHarness';

const recent = '2026-11-01T10:00:00.000Z';
export const older = '2026-10-16T10:00:00.000Z';
export const now = '2026-11-02T06:00:00.000Z';
export const timeZone = 'America/New_York';
export const historicalWindow = {
  fromInclusive: '2026-10-01T04:00:00.000Z',
  toExclusive: now,
  timeZone,
};
export const boundedWindow = {
  ...historicalWindow,
  fromInclusive: '2026-10-27T04:00:00.000Z',
};
const quantity = (
  id: string,
  concept: string,
  at: string,
  amount: number,
  unit: string,
) =>
  HealthObservationSchema.parse({
    ...healthObservation(id, concept, at),
    value: { kind: 'quantity', amount, unit },
    ingestedAt: at,
  });
export const seed = async (database: Parameters<typeof runMigrations>[0]) => {
  const records = createRecordRepository(database);
  await records.transaction(async writer => {
    await writer.put(
      'health_observation',
      quantity('old-evidenced-heart', 'heart_rate', older, 157, 'count/min'),
    );
    await writer.put(
      'health_observation',
      quantity('recent-heart', 'heart_rate', recent, 73, 'count/min'),
    );
    await writer.put(
      'health_observation',
      quantity('recent-activity', 'step_count', recent, 3210, 'count'),
    );
    await writer.put(
      'health_observation',
      HealthObservationSchema.parse({
        ...healthObservation('recent-sleep', 'sleep', recent),
        observationKind: 'other',
        endedAt: '2026-11-01T12:30:00.000Z',
        value: { kind: 'text', text: 'asleepCore' },
        ingestedAt: recent,
      }),
    );
    await writer.put('medication_definition', {
      ...medicationDefinition('medication-1', recent),
      displayText: '합성 최근 복약',
    });
    await writer.put('dose_event', {
      ...importedDoseEvent('recent-dose', recent, 'taken'),
      ingestedAt: recent,
    });
  });
};
type Fixture = Parameters<typeof runHealthSummaryGeneration>[0];
type Invoke = NonNullable<NonNullable<Fixture['scenario']>['invoke']>;
export const namedSender =
  (
    hold?: (store: ReturnType<typeof createConversationSessions>) => void,
  ): Invoke =>
  async service => {
    const store = createConversationSessions();
    const id = store.getSnapshot().activeId;
    const userPrompt = conversationIntentRequests['health-summary'];
    hold?.(store);
    let raw: Awaited<ReturnType<typeof service>> | undefined;
    const send: ReturnType<typeof createConversationHealthSummary> =
      createConversationHealthSummary(async (...args) => {
        raw = await service(...args);
        return raw;
      });
    try {
      expect(
        selectConversationChoice(store, 'health-summary', () => true),
      ).toBe(true);
      await sendExplicitHealthSummaryQuickPrompt(
        store,
        id,
        userPrompt,
        (question, _history, signal, observer) =>
          send({ question }, signal!, observer),
      );
      if (!raw)
        throw new Error('The genuine quick choice did not reach the service.');
      return raw;
    } finally {
      store.dispose();
    }
  };
