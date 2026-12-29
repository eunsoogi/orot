import { Alert } from 'react-native';
import {
  InMemoryFakeLanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createDailyReportIdentity } from '@orot/domain';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { baseConversationPermissions } from '../../../agent/execution/conversationSettingsPermissions';
import { createSettingsConsentAuthorization } from '../../../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../../agent/execution/settingsConsentCatalog';
import type { SettingsConsentGrant } from '../../../agent/execution/settingsConsentGrant';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportService } from '../dailyReportService';
import { dailyDocumentQuoteOutput } from '../dailyReportDocumentQuoteStage';
import {
  dailyFixtureLinkArgs,
  prepareLinkedRows,
  seedLinkedWorkout,
} from './dailyLinkedRows';
import type { DailyLinkName } from '../dailyLinkedSource';
import {
  reportRequest,
  selectedReportProvider,
} from './dailyReportFailureStageFixtures';
import { encodeDailyGraphResult } from './encodeDailyGraphResult';
import { materialConceptWord } from '../materialWords';

/** A saved Settings grant, with or without the wider v3 Daily Summary rows. */
export function cloudGrant(
  model: Pick<
    SettingsConsentGrant['identity'],
    'providerId' | 'modelId' | 'recipient'
  >,
  extended: boolean,
): SettingsConsentGrant {
  return {
    version: 1,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    identity: {
      ...model,
      authorityGeneration: 'gen-1',
      credentialEpoch: 'epoch-1',
    },
    permissions: extended
      ? baseConversationPermissions
      : baseConversationPermissions.filter(
          row =>
            !(
              row.purpose === 'daily_report' &&
              row.policyVersion.endsWith('-v3')
            ),
        ),
  };
}

export function cloudConsent(
  providerId: string,
  modelId: string,
  recipient: string,
  extended: boolean,
  live = () => true,
) {
  const grant = cloudGrant({ providerId, modelId, recipient }, extended);
  return createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    resolveOwner: async () => ({
      slot: 'conversation',
      domain: 'model',
      identity: grant.identity,
      isCurrent: live,
    }),
    readGrant: async () => grant,
  });
}

/** Shared synthetic Daily Summary runner comparing on-device and cloud models. */
export async function runDailySummaryParityCase(input: {
  remote: boolean;
  extended: boolean;
  docTitle: string;
  docBody: string;
  sequence?: readonly string[];
  mutateAfterLinks?: (
    memories: Awaited<ReturnType<typeof prepareLinkedRows>>['memories'],
    memoryId: string,
    revokeConsent: () => void,
  ) => Promise<void>;
}) {
  const requests: LanguageModelRequest[] = [];
  let outcome: Awaited<ReturnType<ReturnType<typeof createDailyReportService>>>;
  let reopened: Awaited<
    ReturnType<ReturnType<typeof createDailyReportStorage>['lookup']>
  >;
  let memoryId = '';
  const ask = jest.spyOn(Alert, 'alert');
  await withReopenableDatabase(async ({ database }) => {
    const { memories, memory } = await prepareLinkedRows(database);
    memoryId = memory.id;
    await seedLinkedWorkout(database);
    await saveSyntheticDocument(
      database,
      syntheticCheckupDocument(undefined, input.docTitle, input.docBody),
      '2035-01-01T00:00:00+00:00',
      '2035-01-01T06:00:00.000Z',
    );
    const provider = new InMemoryFakeLanguageModelProvider({
      capabilities: {
        streaming: false,
        toolCalling: true,
        structuredOutput: true,
      },
    });
    const selected = selectedReportProvider(provider, input.remote);
    let consentLive = true;
    const consent = input.remote
      ? cloudConsent(
          selected.provider.id,
          selected.modelId,
          selected.recipient,
          input.extended,
          () => consentLive,
        )
      : { authorize: async () => 'renewal_required' as const };
    const sequence = input.sequence ?? [
      appDataReads.memory,
      appDataReads.generated,
      appDataReads.conversation,
      appDataReads.research,
      appDataReads.documents,
    ];
    let step = 0;
    let heartIndex = 0;
    let workoutIndex = 1;
    let docIndex = -1;
    jest.spyOn(provider, 'generate').mockImplementation(async request => {
      requests.push(request);
      const userContent = () => {
        const msg = request.messages.find(m => m.role === 'user');
        return msg && msg.role === 'user' && typeof msg.content === 'string'
          ? msg.content
          : '';
      };
      if (request.responseFormat?.name === dailyDocumentQuoteOutput.name) {
        const user = JSON.parse(userContent()) as {
          index: number;
          text: string;
        };
        docIndex = user.index;
        const start = user.text.indexOf(input.docBody.slice(0, 12));
        return {
          ok: true,
          value: {
            text: JSON.stringify({
              ranges: [
                { start: Math.max(0, start), end: Math.max(12, start + 24) },
              ],
            }),
            finishReason: 'complete',
            toolCalls: [],
          },
        };
      }
      if (step === 0) {
        const user = JSON.parse(userContent()) as {
          facts: { index: number; text: string }[];
        };
        heartIndex = user.facts.findIndex(f =>
          f.text.includes(materialConceptWord('heart_rate')),
        );
        workoutIndex = user.facts.findIndex(f =>
          f.text.includes(materialConceptWord('workout_duration')),
        );
      }
      if (step < sequence.length) {
        const name = sequence[step++]!;
        return {
          ok: true,
          value: {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: `call-${step}`,
                name,
                arguments:
                  name === appDataReads.documents
                    ? { query: 'checkup' }
                    : dailyFixtureLinkArgs(name as DailyLinkName),
              },
            ],
          },
        };
      }
      if (input.mutateAfterLinks) {
        await input.mutateAfterLinks(memories, memory.id, () => {
          consentLive = false;
        });
      }
      const indexes = [
        heartIndex,
        workoutIndex,
        ...(docIndex >= 0 ? [docIndex] : []),
      ];
      return {
        ok: true,
        value: {
          text: encodeDailyGraphResult({ indexes }),
          finishReason: 'complete',
          toolCalls: [],
        },
      };
    });
    outcome = await createDailyReportService({
      database,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'synthetic-parity-run',
      resolveSelected: async () => selected,
      consent,
    })(reportRequest());
    reopened = await createDailyReportStorage(database).lookup(
      createDailyReportIdentity('2035-01-01', 'UTC'),
    );
  });
  return { outcome: outcome!, reopened: reopened!, requests, ask, memoryId };
}
