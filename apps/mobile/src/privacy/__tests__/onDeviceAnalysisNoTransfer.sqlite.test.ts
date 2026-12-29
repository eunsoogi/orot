import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  publicMedicalSearchConsentScope,
  publicWebSearchConsentScope,
  visitConsentScope,
} from '../../agent/execution/inferenceConsentScopes';
import { createSettingsConsentAuthorization } from '../../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import { modelResponseFixture } from '../../agent/visitQuestions/testSupport/modelResponseFixture';
import { onDeviceReport } from '../../agent/visitQuestions/testSupport/onDeviceReport';
import {
  preparedContext,
  successfulOutputs,
} from '../../agent/visitQuestions/testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../../agent/visitQuestions/workflow';
import { streamFromComplete } from '../../aiFeatures/integration/testSupport/streamFromComplete';
import * as nativeModules from '../../native/requireNativeModule';
import { fetchApiHttpTransport } from '../../providers/apiKey/apiKeyHttp';
import { nativeHttpEventStreamModule } from '../../providers/apiKey/nativeApiHttpStreamModule';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import {
  createUnifiedConsentChoicesStore,
  noUnifiedConsentChoices,
} from '../../storage/unifiedConsentChoices';

const originalFetch = globalThis.fetch;
const send = jest.fn(async () => {
  throw new Error('Synthetic network refusal');
});
const startStream = jest.fn();
let connection: ReturnType<typeof openSqliteTestDatabase>;

beforeEach(() => {
  connection = openSqliteTestDatabase(':memory:');
  globalThis.fetch = send as unknown as typeof fetch;
  jest.spyOn(nativeModules, 'optionalNativeModule').mockReturnValue({
    start: startStream,
    cancel: jest.fn(),
  } as never);
});
afterEach(() => {
  connection.close();
  globalThis.fetch = originalFetch;
  jest.restoreAllMocks();
  send.mockClear();
  startStream.mockClear();
});

const everyChoice = { privacyPolicy: true, overseasTransfer: true };

test.each([
  ['declined', noUnifiedConsentChoices],
  ['selected', everyChoice],
  ['only the policy confirmed', { ...everyChoice, overseasTransfer: false }],
])(
  'on-device analysis finishes and sends nothing with the rows %s',
  async (_label, choices) => {
    await createUnifiedConsentChoicesStore(connection.database).choose(choices);
    const prepared = preparedContext();
    const native = new FakeNativeBridge();
    streamFromComplete(native);
    const outputs = successfulOutputs(
      prepared.initialEvidence,
      prepared.supplementalEvidence,
    );
    let calls = 0;
    native.generate = jest.fn(async () =>
      modelResponseFixture(outputs[calls++] ?? ''),
    );
    const result = await runVisitQuestionWorkflow({
      prepared,
      ...onDeviceReport(new AppleFoundationModelsProvider(native)),
      signal: new AbortController().signal,
    });
    expect(result.status).toBe('ready');
    expect(native.generate).toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(startStream).not.toHaveBeenCalled();
  },
);

test('the network guards see a remote request', async () => {
  await expect(
    fetchApiHttpTransport({
      method: 'POST',
      url: 'https://remote.invalid/v1',
      headers: {},
      body: '{}',
    }),
  ).rejects.toThrow('network');
  expect(send).toHaveBeenCalledTimes(1);
  nativeHttpEventStreamModule()?.start('id', 'https://remote.invalid', {}, '');
  expect(startStream).toHaveBeenCalledTimes(1);
});

test.each([
  ['model', visitConsentScope],
  ['public-web', publicWebSearchConsentScope],
  ['medical-search', publicMedicalSearchConsentScope],
] as const)(
  'selecting both rows grants nothing to a remote %s request',
  async (domain, scope) => {
    await createUnifiedConsentChoicesStore(connection.database).choose(
      everyChoice,
    );
    const grants = createSettingsConsentStorage(connection.database);
    const readGrant = jest.fn(grants.read);
    const identity = {
      providerId: 'synthetic',
      modelId: 'synthetic-model',
      recipient: 'Synthetic recipient',
      authorityGeneration: 'synthetic-generation',
      credentialEpoch: 'synthetic-epoch',
    };
    const port = createSettingsConsentAuthorization({
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      resolveOwner: async () => ({
        slot: 'conversation',
        domain,
        identity,
        isCurrent: () => true,
      }),
      readGrant,
    });
    const request: OutboundProcessingRequest = {
      ...identity,
      operationRunId: 'run',
      remoteProcessing: true,
      consentScope: scope,
      allowedScope: { sourceKinds: [] },
      payload: { messages: [{ role: 'user', content: 'Synthetic' }] },
      signal: new AbortController().signal,
    };
    expect(await port.authorize(request)).toBe('renewal_required');
    expect(readGrant).toHaveBeenCalledWith('conversation', domain);
    readGrant.mockClear();
    expect(await port.authorize({ ...request, remoteProcessing: false })).toBe(
      'authorized',
    );
    expect(readGrant).not.toHaveBeenCalled();
  },
);
