// First, because this fixture mocks the keychain and native modules below.
import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { AppState } from 'react-native';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { createSettingsConsentAuthorization } from '../../../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../../agent/execution/settingsConsentCatalog';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import { productionSettingsConsentReadServices } from '../../../agent/execution/SettingsConsentReadServices';
import { bindAppleImageInput } from '../../../providers/apple/imageInput';
import * as apple from '../../../providers/apple/nativeBridge';
import { appleImageInputFixture } from '../../../providers/apple/testSupport/appleImageInputFixture';
import { imageInputPort } from '../../../providers/imageInputPort';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { installFirstWriteSchema } from '../../../storage/firstWriteSchema';
import * as boundary from '../../../storage/guardedMutationBoundary';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { createDailyReportService } from '../dailyReportService';
import { materialConceptWord } from '../materialWords';
import { prepareLinkedRows } from './dailyLinkedRows';
import { encodeDailyGraphResult } from './encodeDailyGraphResult';
import { pauseDailyConversation } from './pauseDailyConversation';
import { streamFromComplete } from './streamFromComplete';
import { addMeal } from './visitConversationEvidenceFixture';

export const pausedReportModels = ['on-device', 'cloud'] as const;
export type PausedReportModel = (typeof pausedReportModels)[number];

const contextWindow = 32_000;
const observation = JSON.stringify(['손등의 붉은 부위']);
const text = (value: string) => ({
  text: value,
  toolCalls: [],
  finishReason: 'complete' as const,
});

/** Counts the report's calls and the opening reply apart, and answers both. */
function syntheticModel() {
  const reports: LanguageModelRequest[] = [];
  const openings: LanguageModelRequest[] = [];
  const answer = async (request: LanguageModelRequest) => {
    if (!JSON.stringify(request.messages[0]).includes('Daily')) {
      openings.push(request);
      return text('');
    }
    reports.push(request);
    const user = request.messages.find(message => message.role === 'user');
    const { facts } = JSON.parse(
      user?.role === 'user' ? String(user.content) : '{}',
    );
    const heart = facts.find((fact: { text: string }) =>
      fact.text.includes(materialConceptWord('heart_rate')),
    );
    return text(encodeDailyGraphResult({ indexes: [heart.index] }));
  };
  return { reports, openings, answer };
}
type Answer = ReturnType<typeof syntheticModel>['answer'];

async function openOnDevice(answer: Answer) {
  const native = appleImageInputFixture({
    reply: async () => ({ text: observation }),
  });
  const option = createAppleSelectionOption('available', contextWindow, true);
  imageInputPort(option.provider, native.onDevice.recipient);
  bindAppleImageInput(() => native.native);
  const bridge = apple.appleFoundationModelsNativeBridge;
  jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('1');
  jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
    status: 'available',
    nativeContextAdmission: true,
    contextWindowTokens: contextWindow,
  });
  streamFromComplete(bridge);
  jest.spyOn(bridge, 'generate').mockImplementation(answer);
  const ready = selectedTextProvider(
    option.provider,
    false,
    option.modelId,
    settingsConsentRecipient(option.provider.id)!,
  );
  let witness: (() => boolean) | null = null;
  const photos = await openPhotoAnalysis(
    {},
    {
      ...ready,
      option,
      onDeviceSelectionWitness: {
        isCurrent: () => witness?.() === true,
        subscribe: (listener: () => void) =>
          providerSelectionStore.subscribeChanges(listener),
      },
    },
  );
  await providerSelectionStore.save(ready.selection);
  /** The app resolves the saved model again for each new request. */
  const resolve = () => {
    witness = providerSelectionStore.liveWitness();
  };
  resolve();
  return { photos, resolve };
}

async function openCloud(answer: Answer) {
  const photos = await openPhotoAnalysis({ reply: () => observation });
  const { provider, option } = photos.selected;
  Object.assign(provider.capabilities, {
    contextWindowTokens: contextWindow,
    toolCalling: true,
    structuredOutput: true,
  });
  Object.assign(option, { contextWindowTokens: contextWindow });
  jest.spyOn(provider, 'generate').mockImplementation(async request => ({
    ok: true,
    value: await answer(request),
  }));
  if (provider.stream)
    jest
      .spyOn(provider as Required<typeof provider>, 'stream')
      .mockImplementation(async function* (request) {
        yield {
          ok: true,
          value: { type: 'completed', response: await answer(request) },
        } as never;
      });
  await photos.approve('analysis', true);
  return { photos, resolve: () => {} };
}

/** The shipping Daily Summary service over the real Settings, photo and meal
 * stores, for one synthetic day. */
export async function openPausedReportDay(
  kind: PausedReportModel,
  options: { readonly photo?: boolean; readonly meal?: boolean } = {},
) {
  const model = syntheticModel();
  const { photos, resolve } = await (
    kind === 'cloud' ? openCloud : openOnDevice
  )(model.answer);
  const database = await openLocalAgentMemoryDatabase();
  await prepareLinkedRows(database);
  if (options.photo)
    await photos.add('1', [firstJPEG], 1, '2035-01-01T02:00:00.000Z');
  if (options.meal)
    await addMeal(photos, 'synthetic-lunch', 'a', '2035-01-01T02:15:00.000Z');
  await database.transaction(installFirstWriteSchema);
  await initializeMemoryOnlyTempStore(database);
  // The native database proves memory-only sorting; test SQLite cannot.
  const protectedRead = boundary.protectedSqlRead;
  jest
    .spyOn(boundary, 'protectedSqlRead')
    .mockImplementation(
      sql => sql === 'PRAGMA temp_store = MEMORY' || protectedRead(sql),
    );
  const consent = createSettingsConsentAuthorization({
    resolveOwner: productionSettingsConsentReadServices.resolveOwner,
    readGrant: productionSettingsConsentReadServices.readGrant,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
  });
  markSettingsOnlyExecutionConsent(consent);
  let run = 0;
  const day = { ...model, photos, database, resolve, today: true };
  const service = createDailyReportService({
    database,
    now: () => '2035-01-01T12:00:00Z',
    createRunId: () => `synthetic-run-${++run}`,
    resolveSelected: async () => photos.selected,
    openNativeDailyDocumentOwner: dailyDocumentOwner(() => true),
    isWarmDayCurrent: () => day.today,
    consent,
  });
  return Object.assign(day, { service });
}
export type PausedReportDay = Awaited<ReturnType<typeof openPausedReportDay>>;

/** Pauses the report in the background, as iOS does when its time runs out. */
export async function pauseReportDay(
  day: PausedReportDay,
  options: Pick<
    NonNullable<Parameters<typeof pauseDailyConversation>[2]>,
    'shortcut' | 'beforeStart'
  > & { readonly settle?: (change: () => unknown) => Promise<unknown> } = {},
) {
  const { state } = day.photos;
  let protectedData = true;
  let lease = true;
  const settle = options.settle ?? (async change => change());
  const paused = await pauseDailyConversation(day.database, day.service, {
    ...options,
    execution: {
      bridgeAvailable: true,
      currentPhase: () =>
        AppState.currentState as 'active' | 'background' | 'inactive',
      isActive: async () => lease,
      protectedDataAvailable: async () => protectedData,
    },
    beforePause: () =>
      settle(() => {
        state.phase('inactive');
        state.phase('background');
      }),
  });
  const phase = (next: 'active' | 'inactive' | 'background') => {
    state.phase(next);
    paused.emit({ kind: next === 'active' ? 'foreground' : 'phase' });
  };
  await settle(() => phase('active'));
  return {
    ...paused,
    session: () => paused.sessions.getSnapshot().sessions[0]!,
    phase,
    lock() {
      protectedData = false;
      state.loseProtection();
      paused.emit({ kind: 'protectedData', available: false });
    },
    unlock() {
      protectedData = true;
      state.regainProtection();
      paused.emit({ kind: 'protectedData', available: true });
    },
    expire() {
      lease = false;
      paused.emit({
        kind: 'expired',
        requestId: paused.begin.mock.lastCall![0],
      });
    },
    /** Unlocked, active, on the same day and with the model resolved again. */
    recover() {
      protectedData = true;
      lease = true;
      day.today = true;
      state.regainProtection();
      phase('active');
      day.resolve();
    },
  };
}
export type PausedReport = Awaited<ReturnType<typeof pauseReportDay>>;
