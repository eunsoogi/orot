import {
  MEAL_LIMITS,
  newMealFromPhotos,
  type MealMenuItem,
} from '@orot/domain';
import {
  insertMeal,
  runMigrations,
  type SqlDatabase,
  type StoredMeal,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { InferenceConsentReceipts } from '../../agent/execution/rememberedInferenceConsent';
import type {
  ConversationPhotoReply,
  ConversationPhotoSendInput,
} from '../../aiFeatures/integration/conversationModelPhotoInput';
import { createMealMenuAutoAnalysisStore } from '../mealMenuAutoAnalysisSetting';
import { createMealMenuRecognitionConsent } from '../mealMenuRecognitionConsent';
import type { SupportedPhotoInput } from '../mealMenuRecognitionGate';
import { createMealMenuRecognitionStore } from '../mealMenuRecognitionStore';
import { preparedPhoto } from './dietTestSupport';

/** Synthetic meals, photos, receipts and replies only. No real AI or device is used. */
export const lookupNow = '2026-12-07T06:00:00.000Z';

export function memoryReceipts(): InferenceConsentReceipts & {
  digests: Set<string>;
} {
  const digests = new Set<string>();
  return {
    digests,
    has: async digest => digests.has(digest),
    save: async (digest, valid) => {
      if (valid()) digests.add(digest);
    },
    clear: async () => digests.clear(),
  };
}

export const sha256 = async (value: string) =>
  (
    require('node:crypto') as {
      createHash(name: string): {
        update(text: string): { digest(encoding: 'hex'): string };
      };
    }
  )
    .createHash('sha256')
    .update(value)
    .digest('hex');

interface NodeBytes {
  [index: number]: number;
  toString(encoding: 'base64'): string;
}
/** Node's Buffer, typed locally because the app's TypeScript setup has no Node types. */
export const bytes = (
  require('node:buffer') as {
    Buffer: {
      from(values: number[]): NodeBytes;
      alloc(size: number, fill: number): NodeBytes;
    };
  }
).Buffer;

/** A bounded synthetic JPEG standing in for one normalized clean copy. */
export const cleanJpeg = (seed: number) =>
  bytes.from([0xff, 0xd8, 0xff, seed, 0xff, 0xd9]).toString('base64');

export function fakePhotoInput(
  reply: (
    call: ConversationPhotoSendInput,
  ) => Promise<ConversationPhotoReply> | ConversationPhotoReply,
  identity: Partial<Pick<SupportedPhotoInput, 'providerId' | 'modelId'>> = {},
) {
  const send = jest.fn(async (call: ConversationPhotoSendInput) => reply(call));
  const input: SupportedPhotoInput = {
    status: 'supported',
    providerId: identity.providerId ?? 'synthetic-provider:account-a:model-a',
    modelId: identity.modelId ?? 'model-a',
    recipient: 'Synthetic recipient',
    providerName: 'Synthetic provider',
    modelName: 'Synthetic model',
    send,
  };
  return { input, send };
}

export async function lookupFixture() {
  const connection = openSqliteTestDatabase(':memory:');
  const database: SqlDatabase = connection.database;
  await runMigrations(database);
  const receipts = memoryReceipts();
  const consent = createMealMenuRecognitionConsent({
    receipts,
    digest: sha256,
  });
  const saved = createMealMenuRecognitionStore(async () => database);
  // SQLite keeps at most five photos of a meal today. Recognition has no such limit, so
  // the photos beyond it exist only in what this store reads, not in the database.
  const beyond = new Map<string, StoredMeal['photos']>();
  const store: typeof saved = {
    ...saved,
    async readMeal(id) {
      const stored = await saved.readMeal(id);
      return (
        stored && {
          ...stored,
          photos: [...stored.photos, ...(beyond.get(id) ?? [])],
        }
      );
    },
    complete(id, names, now, input) {
      const extra = new Set(beyond.get(id)?.map(photo => photo.id));
      const source = input?.source && {
        ...input.source,
        photos: input.source.photos.filter(photo => !extra.has(photo.id)),
      };
      return saved.complete(id, names, now, input && { ...input, source });
    },
  };
  const setting = createMealMenuAutoAnalysisStore(database);
  const photoSource = {
    cleanPhotos: jest.fn(async (ids: readonly string[]) =>
      ids.map((_, i) => cleanJpeg(i)),
    ),
  };
  let hashes = 0;
  async function addMeal(
    id: string,
    options: { photos?: number; menu?: MealMenuItem[] } = {},
  ) {
    const photos = Array.from({ length: options.photos ?? 1 }, (_, order) => ({
      ...preparedPhoto('a'),
      contentHash: `sha256:${String((hashes += 1)).padStart(64, '0')}`,
      mealId: id,
      order,
    }));
    const stored = photos.slice(0, MEAL_LIMITS.photosPerMeal);
    beyond.set(id, photos.slice(stored.length));
    const meal = {
      ...newMealFromPhotos(id, stored, lookupNow),
      partySize: 3,
      menuItems: options.menu ?? [],
    };
    await insertMeal(database, meal, stored);
    return { meal, photos };
  }
  return {
    database,
    receipts,
    consent,
    store,
    setting,
    photoSource,
    addMeal,
    close: connection.close,
  };
}
