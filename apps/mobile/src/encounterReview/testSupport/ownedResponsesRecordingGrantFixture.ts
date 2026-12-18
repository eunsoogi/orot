import './mockRecordingReviewPorts';
import '../../../test-support/mocks/localAndMemoryStorage';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/focusedNavigator';
import { render } from '@testing-library/react-native';
import { createElement, useLayoutEffect } from 'react';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { seedSelectedEncounterDetails } from '../../../e2e/selectedEncounterRecordings';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { createConsentAuthority } from '../../agent/execution/consentAuthority';
import { resolveSettingsConsentOwner } from '../../agent/execution/settingsConsentOwner';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../agent/execution/settingsConsentCatalog';
import type { SettingsConsentGrant } from '../../agent/execution/settingsConsentGrant';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../../providers/openAiResponses/openAiResponsesIdentity';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import {
  RecordingSelectionProvider,
  useRecordingSelection,
  type RecordingSelection,
} from '../../recording/RecordingSelectionContext';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import type {
  SettingsConsentDomain,
  SettingsConsentSlot,
} from '../../storage/settingsConsentStorage';

jest.mock('../../agent/polyfills', () => ({}));
jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (text: string) =>
    require('node:crypto').createHash('sha256').update(text).digest('hex'),
}));
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    accountStatus: jest.fn(),
    accountRevisionMatches: jest.fn(),
    loadMenuResponsesCatalogProof: jest.fn(),
    refreshMenuResponsesCatalog: jest.fn(),
    consentAccountEpoch: jest.fn(),
    responsesCredentials: jest.fn(() => {
      throw new Error('No credential may be read.');
    }),
  },
}));
// Keep the stock mounted authorization and hook; only playback and native system adapters are faked.
jest.doMock('../../agent/execution/useInferenceConsent', () =>
  jest.requireActual('../../agent/execution/useInferenceConsent'),
);
const { RecordingReviewRoute } =
  require('../../routes/RecordingReviewRoute') as typeof import('../../routes/RecordingReviewRoute');

export const responsesPair = {
  providerId: OPENAI_RESPONSES_PROVIDER_ID,
  modelId: 'gpt-5.4',
};
const owner = { isCurrent: () => true, subscribe: () => () => {} };
export const syntheticResponsesEpoch = 'b'.repeat(64);
const generation = 'a'.repeat(64);
export type ResponsesRecordingGrantMode =
  | 'exact grant'
  | 'no grant'
  | 'other recipient'
  | 'other model'
  | 'other account epoch'
  | 'retired before start'
  | 'revoked during first page';

function SelectedDetail({ value }: { value: RecordingSelection }) {
  const { select } = useRecordingSelection();
  useLayoutEffect(() => select(value), [select, value]);
  const props = { routeOwner: owner };
  return createElement<typeof props>(RecordingReviewRoute, props);
}

function syntheticAuthority(mode: ResponsesRecordingGrantMode) {
  let state: unknown = {
    version: 1,
    generation,
    status: mode === 'retired before start' ? 'revoked' : 'active',
  };
  return createConsentAuthority(
    {
      async read() {
        return state;
      },
      async write(value) {
        state = value;
      },
    },
    () => 'c'.repeat(64),
  );
}

function existingGrant(
  mode: ResponsesRecordingGrantMode,
): SettingsConsentGrant | null {
  if (mode === 'no grant') return null;
  return {
    version: 1,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    identity: {
      ...responsesPair,
      modelId:
        mode === 'other model' ? 'different-model' : responsesPair.modelId,
      recipient:
        mode === 'other recipient'
          ? 'Foreign synthetic recipient'
          : 'OpenAI API',
      credentialEpoch:
        mode === 'other account epoch'
          ? 'd'.repeat(64)
          : syntheticResponsesEpoch,
      authorityGeneration: generation,
    },
    permissions: settingsPermissionsForFeature(
      'conversation',
      responsesPair.providerId,
    ).filter(p => p.purpose === 'encounter_transcript_review'),
  };
}

type GrantFixture = {
  ordered: import('@orot/domain').TranscriptEvidenceSegment[];
  authority: ReturnType<typeof createConsentAuthority>;
  readGrant: jest.Mock<
    Promise<SettingsConsentGrant | null>,
    [SettingsConsentSlot, SettingsConsentDomain]
  >;
};

/** Preserve real Settings authorization; synthesize only the isolated account and receipt storage. */
export function withResponsesRecordingGrant(
  count: 9 | 65,
  mode: ResponsesRecordingGrantMode,
  run: (fixture: GrantFixture) => Promise<void>,
) {
  return withMigratedDatabase(async ({ database: raw, filename }) => {
    expect(filename).toBe(':memory:');
    const database = guardedNativeDatabase(raw);
    const repository = createRecordRepository(database);
    const base = 'synthetic-responses-settings';
    const source = base + ':' + count;
    await seedSelectedEncounterDetails(repository, base);
    const record = await repository.get('source_record', source);
    if (record?.sourceKind !== 'audio_recording')
      throw new Error('No owned synthetic recording.');
    const before = await repository.transcripts.listForRecording(source);
    const current = new Map<number, (typeof before)[number]>();
    for (const row of before)
      if ((current.get(row.segmentOrdinal)?.revision ?? 0) < row.revision)
        current.set(row.segmentOrdinal, row);
    const ordered = [...current.values()].sort(
      (a, b) => a.segmentOrdinal - b.segmentOrdinal,
    );
    expect(ordered).toHaveLength(count);
    expect(ordered.at(-1)?.revision).toBe(2);
    const beforeSpans = await repository.list('evidence_span');
    const authority = syntheticAuthority(mode);
    const grant = existingGrant(mode);
    const readGrant = jest.fn(
      async (slot: SettingsConsentSlot, domain: SettingsConsentDomain) => {
        expect([slot, domain]).toEqual(['conversation', 'model']);
        return grant;
      },
    );
    const resolveOwner = jest
      .fn<
        ReturnType<typeof resolveSettingsConsentOwner>,
        Parameters<typeof resolveSettingsConsentOwner>
      >()
      .mockImplementation(request => {
        expect(request).toMatchObject({
          ...responsesPair,
          recipient: 'OpenAI API',
          allowedScope: {
            sourceKinds: ['personal_record'],
            sourceIds: [source],
          },
          consentScope: {
            purpose: 'encounter_transcript_review',
            policyVersion: 'single-recording-v1',
            dataCategories: ['selected_recording_transcript'],
          },
        });
        return resolveSettingsConsentOwner(request);
      });
    jest.mocked(openLocalStorage).mockResolvedValue(repository);
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
    jest.mocked(settingsConsentAuthority).mockImplementation(slot => {
      expect(slot).toBe('conversation');
      return authority;
    });
    jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(responsesPair);
    jest
      .spyOn(providerSelectionStore, 'liveWitness')
      .mockReturnValue(() => true);
    const value: RecordingSelection = {
      summary: {
        source: record,
        durationMs: 3000,
        transcriptReviewState: 'unreviewed',
      },
      autoPlay: false,
    };
    expect(await resolveSelectedAiProvider()).toMatchObject({
      status: 'ready',
      selection: responsesPair,
      remoteProcessing: true,
    });
    const view = await render(
      createElement(
        SettingsConsentReadServicesContext.Provider,
        { value: { readGrant, resolveOwner } },
        createElement(RecordingSelectionProvider, {
          children: createElement(SelectedDetail, { value }),
        }),
      ),
    );
    try {
      await run({ ordered, authority, readGrant });
      expect(await repository.list('health_observation')).toEqual([]);
      expect(await repository.list('evidence_span')).toEqual(beforeSpans);
      expect(await repository.transcripts.listForRecording(source)).toEqual(
        before,
      );
      expect(
        (
          await database.execute(
            "SELECT checkpoint_key FROM healthkit_sync_checkpoints WHERE checkpoint_key LIKE 'encounter-approval:%'",
          )
        ).rows,
      ).toEqual([]);
      expect(await providerSelectionStore.load()).toEqual(responsesPair);
    } finally {
      await view.unmount();
    }
  });
}
