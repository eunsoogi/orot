import { openSavedWebSettingsFixture } from '../../providers/selection/testSupport/SavedWebSearchRoundTrip.fixture';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import {
  insertMeal,
  runMigrations,
  setMealMenuRecognition,
} from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
  createdAt,
} from '../../../../../packages/storage/__tests__/mealStorageSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { inferenceConsentCopy } from '../../agent/execution/inferenceConsentCopy';
import { writeMealRecordSharing } from '../../agent/execution/mealRecordSharing';
import { saveModelSettingsConsent } from '../../agent/execution/saveModelSettingsConsent';
import { createSettingsConsentAuthorization } from '../../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import {
  resolveSettingsConsentOwner,
  resolveSettingsConsentTarget,
} from '../../agent/execution/settingsConsentOwner';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  requireSelectedAi,
  resolveSelectedAiProvider,
} from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { conversationPhotoExclusion } from '../analysisExclusions';
import { prepareMealRecordReader } from '../mealRecordEvidence';

const period = {
  fromInclusive: '2026-12-03T00:00:00.000Z',
  toExclusive: '2026-12-08T00:00:00.000Z',
};
const scope = {
  purpose: 'daily_report',
  policyVersion: 'daily-report-analysis-v2',
  dataCategories: ['health_records'],
};

test.each(['local', 'remote'])(
  '%s preparation follows the meal record switch and keeps photo data and display-only meal details out of a synthetic model request',
  async route => {
    const f = openSavedWebSettingsFixture();
    const { database, close } = openSqliteTestDatabase(':memory:');
    const signal = new AbortController().signal;
    const services = {
      resolveOwner: resolveSettingsConsentOwner,
      resolveTarget: resolveSettingsConsentTarget,
      readGrant: jest.fn(f.reloaded.read),
    };
    const consent = createSettingsConsentAuthorization({
      ...services,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    });
    try {
      await runMigrations(database);
      for (const [id, digit] of [
        ['recorded', 'a'],
        ['failed', 'b'],
      ] as const) {
        const photos = [photo(id, 0, hash(digit))];
        await insertMeal(
          database,
          {
            ...mealWith(id, photos),
            slot: id === 'failed' ? 'dinner' : 'lunch',
            menuItems: id === 'failed' ? [] : [food({ nameSource: 'ai' })],
          },
          photos,
        );
        await setMealMenuRecognition(database, id, {
          status: 'failed',
          finishedAt: createdAt,
          reason: 'offline',
        });
      }
      const store = createConversationArtifactStorage(database);
      await store.createSession('synthetic', await store.currentGeneration());
      const attached = '2026-12-04T00:00:00.000Z';
      await store.writeDirectPhotoReply(
        'synthetic',
        0,
        {
          id: 'photo-reply:' + '1'.repeat(32),
          text: 'private-answer',
          authoredCaption: 'private-caption',
          submittedAt: attached,
          createdAt,
          photoCount: 3,
        },
        () => true,
      );
      await database.execute(
        `INSERT INTO conversation_requests
          (id, session_id, session_version, question, created_at, status, input_json)
          VALUES ('legacy', 'synthetic', 0, 'private-question', ?, 'completed', 'private-ocr')`,
        ['2026-12-05T00:00:00.000Z'],
      );
      await database.execute(
        "INSERT INTO conversation_request_sources VALUES ('legacy', '12345678-1234-4234-8234-123456789abc')",
      );
      const notice = await conversationPhotoExclusion(
        { kind: 'daily_report', mode: 'new' },
        () => store.conversationPhotoPresence({ ...period, timeZone: 'UTC' }),
        ['missing'],
      );
      expect(notice).toBe(
        '사진 4장(첨부 날짜 2026-12-04, 2026-12-05)을 반영하지 못했어요. 전송한 사진 파일을 찾을 수 없음',
      );
      const save = async (meals: boolean) => {
        await saveModelSettingsConsent({
          slot: 'conversation',
          selection: f.selection,
          recipient: f.recipient,
          remote: true,
          store: providerSelectionStore,
          signal,
          isCurrent: () => true,
        });
        await writeMealRecordSharing(meals);
      };
      let live = true;
      const local = requireSelectedAi({
        status: 'ready',
        option: apple,
        provider: apple.provider,
        selection: { providerId: apple.provider.id, modelId: apple.modelId },
        modelId: apple.modelId,
        recipient: 'device',
        remoteProcessing: false,
        onDeviceSelectionWitness: {
          isCurrent: () => live,
          subscribe: () => () => {},
        },
      });
      if (route === 'remote') await save(false);
      const selected =
        route === 'local'
          ? local
          : requireSelectedAi(await resolveSelectedAiProvider());
      const input = { selected, signal, scope, services };
      const request = (
        content: string,
        consentScope: OutboundProcessingRequest['consentScope'] = scope,
      ): OutboundProcessingRequest => ({
        operationRunId: 'synthetic',
        ...selected.selection,
        recipient: selected.recipient,
        remoteProcessing: selected.remoteProcessing,
        signal,
        consentScope,
        allowedScope: { sourceKinds: ['personal_record'] },
        payload: { messages: [{ role: 'user', content }] },
      });
      if (route === 'remote') {
        expect(await consent.authorize(request('original'))).toBe('authorized');
        const denied = await prepareMealRecordReader(input);
        const statement = jest.spyOn(database, 'execute');
        const result = await denied!(database, period);
        expect(statement.mock.calls[0]![0]).not.toContain('payload_json');
        expect(result?.modelFacts).toEqual([]);
        expect(result?.sources).toEqual([]);
        expect(result?.exclusion).toMatch(/2건.*전송 동의.*설정/);
        expect(
          (await denied!(database, { ...period, toExclusive: attached }))
            ?.exclusion,
        ).toBeUndefined();
        await save(true);
      } else {
        const provider = { ...apple.provider };
        await expect(
          prepareMealRecordReader({
            ...input,
            selected: { ...local, provider, option: { ...apple, provider } },
          }),
        ).resolves.toBeUndefined();
      }
      const reader = await prepareMealRecordReader(input);
      const result = await reader!(database, period);
      expect(result?.modelFacts).toEqual([
        {
          slot: '점심',
          time: expect.stringMatching(/2026.*12.*7.*12:34/),
          menuNames: ['김치찌개'],
        },
      ]);
      expect(result?.sources).toEqual([
        {
          id: 'recorded',
          label: expect.stringMatching(/식단 기록.*2026.*점심/),
          occurredAt: expect.any(String),
        },
      ]);
      expect(result?.exclusion).toMatch(/1건.*2026.*저녁.*인터넷 연결 안 됨/);
      expect(result?.consentScope?.dataCategories).toEqual([
        'health_records',
        'meal_records',
      ]);
      const outbound = request(
        JSON.stringify(result!.modelFacts),
        result!.consentScope,
      );
      expect(inferenceConsentCopy(outbound).information).toMatch(
        /식단 기록.*식사 시각, 끼니, 메뉴 이름.*사진은 제외/,
      );
      expect(await consent.authorize(outbound)).toBe('authorized');
      expect(result?.isCurrent?.()).toBe(true);
      const fake = new InMemoryFakeLanguageModelProvider({
        id: selected.provider.id,
      });
      const generate = jest.spyOn(fake, 'generate');
      expect((await fake.generate(outbound.payload)).ok).toBe(true);
      // Compare the full adapter input, including keys outside message text.
      expect(generate.mock.calls).toStrictEqual([
        [
          {
            messages: [
              { role: 'user', content: JSON.stringify(result!.modelFacts) },
            ],
          },
        ],
      ]);
      const sent = JSON.stringify(generate.mock.calls[0]![0]);
      expect(sent).toContain('김치찌개');
      expect(sent).not.toContain(notice!);
      expect(sent).not.toMatch(
        /private-|photo|ocr|attachment|count|첨부|2026-12-0[45]|4장|대화에서만|sha256|energyKcal|1인분|recorded|failed|인터넷/i,
      );
      if (route === 'remote') {
        await save(false);
        expect(await consent.authorize(outbound)).toBe('renewal_required');
        expect(await consent.authorize(request('ordinary'))).toBe('authorized');
      } else {
        expect(services.readGrant).not.toHaveBeenCalled();
        live = false;
      }
      expect(result?.isCurrent?.()).toBe(false);
      await expect(reader!(database, period)).resolves.toBeUndefined();
    } finally {
      close();
      f.sql.close();
    }
  },
);
