import { newMealFromPhotos, type MealMenuItem } from '@orot/domain';
import { insertMeal, runMigrations, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { InferenceConsentReceipts } from '../../agent/execution/rememberedInferenceConsent';
import type {
  ConversationPhotoReply,
  ConversationPhotoSendInput,
} from '../../aiFeatures/integration/conversationModelPhotoInput';
import { createMealMenuAutoAnalysisStore } from '../mealMenuAutoAnalysisSetting';
import {
  createMealMenuRecognitionConsent,
  type MealMenuRecognitionConsent,
} from '../mealMenuRecognitionConsent';
import {
  recognitionTarget,
  type SupportedPhotoInput,
} from '../mealMenuRecognitionGate';
import { createMealMenuRecognitionStore } from '../mealMenuRecognitionStore';
import { nextPhotoId, preparedPhoto } from './dietTestSupport';

/** Synthetic meals, photos, receipts and replies only. No real AI or device is used. */
export const lookupNow = '2026-12-07T06:00:00.000Z';

export function memoryReceipts(): InferenceConsentReceipts & {
  digests: Set<string>;
} {
  const digests = new Set<string>();
  return {
    digests,
    has: async digest => digests.has(digest),
    save: async (digest, valid, more = []) => {
      if (valid()) for (const each of [digest, ...more]) digests.add(each);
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

/** What the unified consent of the model settings records; photos that stay on the
 * device need none, so nothing is recorded for them. */
export const consentTo = (
  consent: MealMenuRecognitionConsent,
  input: SupportedPhotoInput,
) => consent.grant(recognitionTarget(input));

/** The row the registration switch had while it also stored the consent it was given with. */
export async function storeSwitchWithConsent(
  f: Pick<Awaited<ReturnType<typeof lookupFixture>>, 'database' | 'setting'>,
  digest: string | null,
) {
  // The first read creates the table.
  await f.setting.read();
  await f.database.transaction(async tx => {
    await tx.execute(
      "INSERT INTO meal_menu_auto_analysis (singleton, state, granted_digest) VALUES (1, 'on', ?)",
      [digest],
    );
  });
}

export async function lookupFixture(filename = ':memory:') {
  const connection = openSqliteTestDatabase(filename);
  const database: SqlDatabase = connection.database;
  await runMigrations(database);
  const receipts = memoryReceipts();
  const consent = createMealMenuRecognitionConsent({
    receipts,
    digest: sha256,
  });
  const store = createMealMenuRecognitionStore(async () => database);
  const setting = createMealMenuAutoAnalysisStore(database);
  const photoSource = {
    cleanPhotos: jest.fn(async (ids: readonly string[]) =>
      ids.map((_, i) => cleanJpeg(i)),
    ),
  };
  // A reopened file already holds photos, and each photo is registered once.
  let hashes = Number(
    (await database.execute('SELECT COUNT(*) AS photos FROM meal_photos'))
      .rows[0]?.photos,
  );
  for (let used = 0; used < hashes; used += 1) nextPhotoId();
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
    const meal = {
      ...newMealFromPhotos(id, photos, lookupNow),
      partySize: 3,
      menuItems: options.menu ?? [],
    };
    await insertMeal(database, meal, photos);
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
