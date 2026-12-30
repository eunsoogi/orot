import './mockRecordingReviewPorts';
import '../../../test-support/mocks/localAndMemoryStorage';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/focusedNavigator';
import { mockKeychain } from '../../providers/apiKey/testSupport/mockApiKeychain';
import { createRecordRepository } from '@orot/storage';
import type { TranscriptEvidenceSegment } from '@orot/domain';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { seedSelectedEncounterDetails } from '../../../e2e/selectedEncounterRecordings';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { commitSettingsConsent } from '../../agent/execution/commitSettingsConsent';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../agent/execution/settingsConsentCatalog';
import { resolveSettingsConsentOwner } from '../../agent/execution/settingsConsentOwner';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../providers/apiKey/apiKeySelectionOptions';
import { syntheticAnthropicKey } from '../../providers/apiKey/testSupport/syntheticApiHttp';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { ownedSqliteFixtureDatabase } from '../../storage/testSupport/nativeTransactionOwnershipFixture';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import type { RecordingSelection } from '../../recording/RecordingSelectionContext';
import { mountOwnedRecordingDetail } from './mountOwnedRecordingDetail';

jest.mock('../../agent/polyfills', () => ({}));
jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (text: string) =>
    require('node:crypto').createHash('sha256').update(text).digest('hex'),
}));
// Override only the common playback fixture's authorization stub.
jest.doMock('../../agent/execution/useInferenceConsent', () =>
  jest.requireActual('../../agent/execution/useInferenceConsent'),
);
const { RecordingReviewRoute } =
  require('../../routes/RecordingReviewRoute') as typeof import('../../routes/RecordingReviewRoute');

export const anthropicEncounter = {
  providerId: 'anthropic-api',
  modelId: 'claude-synthetic-recording',
} as const;
/** Check the exact scoped transcript wire payload, including its declared output maximum. */
export function serializedTranscriptBlock(init: RequestInit | undefined) {
  if (typeof init?.body !== 'string') throw new Error('Expected JSON request');
  const body = JSON.parse(init.body) as {
    model: string;
    max_tokens: number;
    messages: { role: string; content: { type: string; text?: string }[] }[];
  };
  expect(body.model).toBe(anthropicEncounter.modelId);
  expect(body.max_tokens).toBe(23_456);
  const blocks = body.messages.flatMap(({ role, content }) =>
    role === 'user' ? content : [],
  );
  const matching = blocks.flatMap(block => {
    if (block.type !== 'text' || !block.text?.startsWith('{')) return [];
    const value: unknown = JSON.parse(block.text);
    if (typeof value !== 'object' || value === null || !('segments' in value))
      return [];
    return [value.segments];
  });
  expect(matching).toHaveLength(1);
  return matching[0];
}

const recipient = 'Anthropic Claude API';

/** An isolated, already reviewed Settings grant for exactly recording transcripts. */
async function bindSyntheticRecordingGrant(
  grants: ReturnType<typeof createSettingsConsentStorage>,
) {
  const descriptor = apiKeyProviderDescriptor(anthropicEncounter.providerId);
  if (!descriptor || descriptor.recipient !== recipient)
    throw new Error('Synthetic recipient not registered');
  const credentials = apiKeyCredentialStore(descriptor);
  await credentials.saveKey(syntheticAnthropicKey);
  const credential = await credentials.consentCredential();
  if (!credential) throw new Error('Synthetic credential missing');
  const refreshed = await loadApiKeyCatalogOptions(descriptor, {
    explicitRefreshProvider: descriptor.id,
  });
  expect(refreshed.options.map(option => option.modelId)).toEqual([
    anthropicEncounter.modelId,
  ]);
  const authority = settingsConsentAuthority('conversation');
  const signal = new AbortController().signal;
  const permissions = settingsPermissionsForFeature(
    'conversation',
    descriptor.id,
  ).filter(permission => permission.purpose === 'encounter_transcript_review');
  expect(permissions).toHaveLength(1);
  await commitSettingsConsent({
    slot: 'conversation',
    authority,
    grants,
    signal,
    makeGrant: authorityGeneration => ({
      version: 1,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity: {
        ...anthropicEncounter,
        recipient,
        authorityGeneration,
        credentialEpoch: credential.epoch,
      },
      permissions,
    }),
    saveSelection: () => providerSelectionStore.save(anthropicEncounter),
    async isSelectionCurrent() {
      const selected = await providerSelectionStore.load();
      return (
        selected?.providerId === anthropicEncounter.providerId &&
        selected.modelId === anthropicEncounter.modelId
      );
    },
    isPreviousSelectionCurrent: async () => false,
    isCredentialCurrent: async () => credential.isCurrent(),
    isRequestCurrent: () => true,
  });
  expect(await resolveSelectedAiProvider()).toMatchObject({
    status: 'ready',
    selection: anthropicEncounter,
    recipient,
  });
  return authority;
}

type Repository = ReturnType<typeof createRecordRepository>;
type AnthropicReview = {
  readonly ordered: readonly TranscriptEvidenceSegment[];
  readonly repository: Repository;
  readonly grantReads: () => number;
  readonly revoke: () => Promise<unknown>;
  readonly reopen: () => Promise<Repository>;
};

/** Use the same real Settings and recording repositories under an isolated native adapter. */
export async function withAnthropicRecordingDetail(
  run: (fixture: AnthropicReview) => Promise<void>,
) {
  mockKeychain.items.clear();
  return withReopenableDatabase(async connection => {
    const base = 'synthetic-anthropic-encounter';
    const sourceId = base + ':9';
    let database = guardedNativeDatabase(connection.database);
    const opensOwnedWriter = () =>
      createRecordRepository(ownedSqliteFixtureDatabase(connection.database));
    let repository = opensOwnedWriter();
    let grants = createSettingsConsentStorage(database);
    const authority = await bindSyntheticRecordingGrant(grants);
    const wireRepositories = () => {
      jest.mocked(openLocalStorage).mockResolvedValue(repository);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
    };
    wireRepositories();
    await seedSelectedEncounterDetails(repository, base);
    const first = (
      await repository.transcripts.listForRecording(sourceId)
    ).find(segment => segment.segmentOrdinal === 0);
    if (!first) throw new Error('Synthetic first transcript revision missing');
    await repository.transcripts.correct(
      first.id,
      '합성약 A를 처방 내역과 대조했어요.',
      new Date(Date.parse(first.recordedAt) + 1).toISOString(),
    );
    const record = await repository.get('source_record', sourceId);
    if (record?.sourceKind !== 'audio_recording')
      throw new Error('Synthetic source missing');
    const latest = new Map<number, TranscriptEvidenceSegment>();
    for (const row of await repository.transcripts.listForRecording(sourceId))
      if ((latest.get(row.segmentOrdinal)?.revision ?? 0) < row.revision)
        latest.set(row.segmentOrdinal, row);
    const ordered = Array.from(latest.values()).sort(
      (a, b) => a.segmentOrdinal - b.segmentOrdinal,
    );
    const value: RecordingSelection = {
      summary: {
        source: record,
        durationMs: 3000,
        transcriptReviewState: 'unreviewed',
      },
      autoPlay: false,
    };
    const mount = () =>
      mountOwnedRecordingDetail(RecordingReviewRoute, value, {
        readGrant,
        async resolveOwner(request) {
          expect(request).toMatchObject({
            ...anthropicEncounter,
            recipient,
            allowedScope: {
              sourceKinds: ['personal_record'],
              sourceIds: [sourceId],
            },
            consentScope: {
              purpose: 'encounter_transcript_review',
              policyVersion: 'single-recording-v1',
              dataCategories: ['selected_recording_transcript'],
            },
          });
          return resolveSettingsConsentOwner(request);
        },
      });
    const readGrant = jest.fn((...args: Parameters<typeof grants.read>) =>
      grants.read(...args),
    );
    let view = await mount();
    try {
      await run({
        ordered,
        repository,
        grantReads: () => readGrant.mock.calls.length,
        revoke: () => authority.revoke(),
        async reopen() {
          await view.unmount();
          connection.reopen();
          database = guardedNativeDatabase(connection.database);
          repository = opensOwnedWriter();
          grants = createSettingsConsentStorage(database);
          wireRepositories();
          view = await mount();
          return repository;
        },
      });
    } finally {
      await view.unmount();
    }
  });
}
