import { openSavedWebSettingsFixture } from '../../providers/selection/testSupport/SavedWebSearchRoundTrip.fixture';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveModelSettingsConsent } from '../../agent/execution/saveModelSettingsConsent';
import { writeMealRecordSharing } from '../../agent/execution/mealRecordSharing';
import type { PhotoSelection } from '../../agent/execution/analysisPhotoAuthorization';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import * as files from '../../ragConversation/conversationStoredPhotoNativeModule';
import { mockDirectPhotoAppState } from '../../ragConversation/testSupport/mockDirectPhotoAppState';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { runWithConversationPhotos } from '../conversationPhotoAnalysis';
import type {
  PhotoObservation,
  PhotoPresentation,
} from '../conversationImageObservations';

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

export const photoReplyProse =
  'synthetic surrounding prose that must never become evidence';
/** Deliberately untrusted text outside the one complete synthetic JSON answer. */
export function wrappedPhotoReply(
  json: string,
  form: 'bare' | 'described' | 'fenced',
) {
  return form === 'bare'
    ? json
    : form === 'described'
      ? `${photoReplyProse}\n\n${json}`
      : `\`\`\`json\n${json}\n\`\`\`\n${photoReplyProse}`;
}
export const firstJPEG = syntheticDirectJPEG;
// A second synthetic quantization table, keeping the same JPEG structure.
export const secondJPEG = firstJPEG.replace('DAAoH', 'DAAsH');
export const period = {
  fromInclusive: '2026-12-06T15:00:00.000Z',
  toExclusive: '2026-12-07T15:00:00.000Z',
  timeZone: 'Asia/Seoul',
};
export const photoId = (digit: string) => 'photo-reply:' + digit.repeat(32);
export const decoded = (base64: string) =>
  (
    globalThis as unknown as {
      Buffer: { from(value: string, encoding: 'base64'): Uint8Array };
    }
  ).Buffer.from(base64, 'base64');

export async function openPhotoAnalysis(
  options: Parameters<typeof setupPhotoSend>[0] = {},
  override?: PhotoSelection,
) {
  const photo = setupPhotoSend({
    modelId: 'gpt-6.2-sol',
    reply: images =>
      JSON.stringify(
        images.map(image =>
          image === firstJPEG ? '손등의 붉은 부위' : '팔의 푸른 자국',
        ),
      ),
    ...options,
  });
  const selected = override ?? photo.input.selected;
  const settings = openSavedWebSettingsFixture(selected);
  const state = mockDirectPhotoAppState();
  const sql = openSqliteTestDatabase(':memory:');
  await runMigrations(sql.database);
  const database = guardedNativeDatabase(sql.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(db => db === database);
  const store = createConversationArtifactStorage(database);
  await store.createSession('owned', await store.currentGeneration());
  const bundles = new Map<string, readonly string[]>();
  const read = jest.fn(async (id: string, _session: string) => bundles.get(id));
  const save = jest.fn();
  const reconcile = jest.fn();
  const native = jest
    .spyOn(files, 'optionalConversationStoredPhotoModule')
    .mockReturnValue({ read, save, reconcile });
  const add = async (
    digit: string,
    images: readonly string[] | undefined,
    photoCount: number | undefined = images?.length,
    submittedAt = period.fromInclusive,
  ) => {
    const id = photoId(digit);
    if (images) bundles.set(id, images);
    await store.writeDirectPhotoReply(
      'owned',
      0,
      {
        id,
        photoCount,
        submittedAt,
        createdAt: period.toExclusive,
        authoredCaption: 'synthetic private caption',
        text: 'synthetic private answer',
      },
      () => true,
    );
  };
  const legacy = async (digit: string) => {
    await database.execute(
      `INSERT INTO conversation_requests(id,session_id,session_version,question,created_at,status,input_json)
     VALUES(?, 'owned',0,'private question',?,'completed','synthetic invalid OCR')`,
      [digit, period.fromInclusive],
    );
    await database.execute(
      'INSERT INTO conversation_request_sources VALUES (?, ?)',
      [digit, '00000000-0000-4000-8000-000000000001'],
    );
  };
  /** The model settings consent, and the meal record switch of the diet settings. */
  const approve = async (
    mode: 'analysis' | 'text' | 'direct' | 'meal' = 'analysis',
    meals = mode === 'meal',
  ) => {
    await saveModelSettingsConsent({
      slot: 'conversation',
      selection: settings.selection,
      recipient: settings.recipient,
      remote: true,
      search: { medical: false, web: false },
      reviewedPhotoOption: mode === 'direct' ? selected.option : undefined,
      reviewedAnalysisPhotoOption:
        mode === 'analysis' ? selected.option : undefined,
      store: providerSelectionStore,
      signal: photo.controller.signal,
      isCurrent: () => true,
    });
    await writeMealRecordSharing(meals);
  };
  const generate = jest.fn(
    async (
      observations: readonly PhotoObservation[],
      _presentation?: PhotoPresentation,
      _maySend?: () => boolean,
    ) => observations.map(i => i.visualObservation).join(', ') || '나머지 자료',
  );
  const publish = jest.fn(
    (_value: string, _presentation: PhotoPresentation) => true,
  );
  type Input = Parameters<typeof runWithConversationPhotos<string>>[0];
  /** True when the feature continued; `publish` then got what it would show. */
  const run = async (extra: Partial<Input> = {}) => {
    let shown: PhotoPresentation | undefined;
    const done = await runWithConversationPhotos<string>({
      target: { kind: 'daily_report', mode: 'new' },
      period,
      selected,
      signal: photo.controller.signal,
      budget: { images: 10, characters: 400 },
      isCurrent: () => true,
      includes: () => true,
      generate: (observations, presentation, maySend) => {
        shown = presentation;
        return generate(observations, presentation, maySend);
      },
      ...extra,
    });
    if (done && shown) publish(done.value, shown);
    return done !== undefined;
  };
  const remove = (digit: string) =>
    database.execute('INSERT INTO conversation_deleted_artifacts VALUES (?)', [
      photoId(digit),
    ]);
  function close() {
    native.mockRestore();
    state.restore();
    settings.sql.close();
    sql.close();
  }
  return {
    photo,
    selected,
    settings,
    state,
    archive: sql.database,
    store,
    add,
    legacy,
    remove,
    read,
    save,
    reconcile,
    approve,
    generate,
    publish,
    run,
    close,
  };
}
