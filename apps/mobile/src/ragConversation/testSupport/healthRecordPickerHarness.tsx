import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { HealthObservation } from '@orot/domain';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { onDeviceFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { runRagConversationTurn } from '../service';
import { Transcript } from './VerifiedStreamTranscript';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { openLocalStorage } from '../../storage/secureDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import {
  materialArchiveData,
  materialConversationService,
} from './expectMaterialArchive';
import {
  PatternComposer,
  protectGeneratedPatternSelection,
} from './generatedPatternPickerHarness';
import { openSource } from './openConversationReferencePicker';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
}));

export const syntheticAnswer = '선택한 기록에 대한 합성 답변';

/** Two halves that the importer stored for one blood-pressure reading. */
export function pressurePair(id: string, at: string): HealthObservation[] {
  return ['systolic', 'diastolic'].map(part => {
    const record = healthObservation(
      `${id}-${part}`,
      `blood pressure ${part}`,
      at,
    );
    return {
      ...record,
      provenance: {
        ...record.provenance,
        sourceRecordIds: [id, `${id}-${part}-sample`],
      },
    };
  });
}

/** One Apple-calculated row as the importer stores it. */
export function derivedHeartRate(
  type: 'restingHeartRate' | 'walkingHeartRateAverage',
  amount: number,
  at: string,
): HealthObservation {
  const record = healthObservation(
    `healthkit:${type}:sample`,
    type === 'restingHeartRate'
      ? 'resting_heart_rate'
      : 'walking_heart_rate_average',
    at,
  );
  return {
    ...record,
    value: { kind: 'quantity', amount, unit: 'count/min' },
    provenance: { ...record.provenance, sourceRecordIds: ['sample'] },
  };
}

function answerOnce() {
  return jest.fn(async (request: LanguageModelRequest) => {
    const aliases = [
      ...JSON.stringify(request.messages).matchAll(
        /\\"evidenceId\\":\\"(e\d+)\\"/gu,
      ),
    ].map(match => match[1]!);
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: { answerKind: 'grounded', answer: syntheticAnswer },
        citations: [...new Set(aliases)],
      }),
      finishReason: 'complete' as const,
      toolCalls: [],
    });
  });
}

/** The real picker, draft, evidence and archive share one SQLite database.
 * Only native ports and the model are synthetic. */
export async function healthRecordPicker(
  records: readonly HealthObservation[],
  protection: jest.Mock<Promise<boolean>, []>,
  provider: 'cloud' | 'on-device' = 'cloud',
  includeHistory = false,
) {
  const fixture = await setup(':memory:');
  for (const record of records)
    await fixture.repository.put('health_observation', record);
  const database = guardedNativeDatabase(fixture.db);
  // The deletion guard reads the same rows as the picker.
  jest.mocked(openLocalStorage).mockResolvedValue(fixture.repository);
  const boundary = protectGeneratedPatternSelection(database);
  protection.mockImplementation(boundary.current);
  const phases = new Set<(phase: AppStateStatus) => void>();
  const watch = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      phases.add(listener);
      return {
        remove: () => {
          phases.delete(listener);
        },
      };
    });
  let sequence = 0;
  const store = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => fixture.storage,
      createId: () => 'health-send-' + ++sequence,
      now: () => '2026-10-05T00:00:00.000Z',
    }),
  });
  store.directPhotoDrafts.connect();
  const remote = publicEvidenceFixture();
  const fake =
    provider === 'on-device'
      ? {
          ...remote,
          selected: {
            ...onDeviceFileSelection,
            option: {
              ...onDeviceFileSelection.option,
              contextWindowTokens: 8192,
            },
          },
        }
      : remote;
  const model = { recipient: fake.selected.recipient, toolCalling: true };
  const generate = answerOnce();
  // The held-source guard intentionally refuses plain copies of the Apple
  // adapter. Inject synthetic native responses into a real fenced instance.
  const native = new FakeNativeBridge();
  const nativeAnswer = async (request: LanguageModelRequest) => {
    const result = await generate(request);
    if (!result.ok)
      throw Object.assign(new Error('Synthetic native failure'), {
        code:
          result.error.code === 'context_limit'
            ? 'CONTEXT_LIMIT_EXCEEDED'
            : 'GENERATION_FAILED',
      });
    return result.value;
  };
  const providerInstance =
    provider === 'on-device'
      ? new AppleFoundationModelsProvider({
          getAvailability: () => native.getAvailability(),
          cancel: id => native.cancel(id),
          generate: nativeAnswer,
          async *stream(request) {
            yield { type: 'completed', response: await nativeAnswer(request) };
          },
        })
      : undefined;
  const data = {
    ...materialArchiveData(database).data,
    isCurrentDatabase: () => currentCanonicalEvidenceOwner() === database,
  };
  const ragRunner = jest.fn(runRagConversationTurn);
  const invoke = materialConversationService({
    fake,
    data,
    generate,
    model,
    ragRunner,
    providerInstance,
  });
  const send = jest.fn((...args: Parameters<typeof invoke>) => invoke(...args));
  store.setDraft(store.getSnapshot().activeId, '선택한 기록을 설명해 주세요.');
  const ui = (revision: number) => (
    <>
      <PatternComposer store={store} modelRevision={revision} onSend={send} />
      {includeHistory && <Transcript store={store} />}
    </>
  );
  let view = await render(ui(1));
  return {
    ...fixture,
    data,
    store,
    send,
    generate,
    ragRunner,
    authorize: fake.authorize,
    model,
    boundary,
    changeModel: (revision: number) => view.rerender(ui(revision)),
    closeScreen: () => view.unmount(),
    async openScreen() {
      view = await render(ui(1));
    },
    phase: (phase: AppStateStatus) =>
      act(async () => {
        AppState.currentState = phase;
        phases.forEach(listener => listener(phase));
      }),
    /** Opens the picker and applies every date before a test narrows it. */
    async open(range = 'all') {
      await openSource('건강 기록');
      await fireEvent.press(screen.getByTestId('health-record-range-' + range));
    },
    async attach() {
      await act(async () =>
        fireEvent.press(screen.getByTestId('conversation-health-attach')),
      );
    },
    pressSend: () =>
      act(async () =>
        fireEvent.press(screen.getByTestId('rag-conversation-send')),
      ),
    async dispose() {
      await view.unmount();
      store.dispose();
      watch.mockRestore();
      boundary.restore();
      fixture.close();
    },
  };
}
export type HealthRecordPickerFixture = Awaited<
  ReturnType<typeof healthRecordPicker>
>;
