import { render } from '@testing-library/react-native';
import {
  directPhotoPermission,
  directPhotoScopePayload,
} from '../../../agent/execution/directPhotoConsentScope';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../../agent/execution/settingsConsentCatalog';
import { settingsGrantCoversRequest } from '../../../agent/execution/settingsConsentGrant';
import { disclosureFor } from '../../../agent/execution/useModelSettingsReview';
import { finishRagConversation } from '../../../aiFeatures/integration/finishRagConversation';
import { publicEvidenceFixture } from '../../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { conversationExternalEvidence } from '../../../conversationTools/conversationExternalEvidence';
import { t } from '../../../i18n';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type { ApiKeyProviderId } from '../apiKeyProviderTypes';
import {
  syntheticApiHttp,
  syntheticAnthropicModel,
  syntheticKeychain,
} from '../testSupport/syntheticApiHttp';

const mockKeychain = syntheticKeychain();
const callKeychain =
  (name: keyof typeof mockKeychain.module) =>
  (...args: never[]) =>
    (mockKeychain.module[name] as (...a: never[]) => unknown)(...args);
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: callKeychain('getGenericPassword'),
  setGenericPassword: callKeychain('setGenericPassword'),
  resetGenericPassword: callKeychain('resetGenericPassword'),
}));

beforeEach(() => mockKeychain.items.clear());

function buildOption(
  id: ApiKeyProviderId,
  replyStatus = 200,
  replyJson?: unknown,
) {
  const descriptor = apiKeyProviderDescriptor(id)!;
  const raw =
    id === 'anthropic-api'
      ? {
          data: [
            syntheticAnthropicModel('claude-synthetic-vision-search', {
              capabilities: {
                image_input: { supported: true },
                server_tools: { web_search: { supported: true } },
              },
            }),
          ],
        }
      : {
          models: [
            {
              name: 'models/gemini-4-hydrogen',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        };
  const catalog = descriptor.wire.parseModels(raw)!;
  const model = catalog.models[0]!;
  const transport = syntheticApiHttp({
    status: replyStatus,
    json: replyJson ?? {},
  }).transport;
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    catalogModel: model,
    modelId: model.id,
    modelDisplayName: model.displayName,
    requestKey: async () => 'synthetic-key',
    transport,
  });
  return {
    descriptor,
    model,
    provider,
    option: {
      provider,
      modelId: model.id,
      displayName: model.displayName,
      privacyBoundary: 'selected-context-remote' as const,
      availability: { status: 'available' as const },
      recipient: descriptor.recipient,
      billingEntity: descriptor.billingEntity,
    },
  };
}

test('settings cards list only the remaining unsupported features and Gemini notices', async () => {
  const renderCard = (id: ApiKeyProviderId) =>
    render(
      <RegistryApiKeyAccountCard
        store={createApiKeyCredentialStore(apiKeyProviderDescriptor(id)!)}
      />,
    );
  const claude = await renderCard('anthropic-api');
  expect(claude.getByTestId('anthropic-api-unsupported')).toHaveTextContent(
    '음성 대화에는 아직 쓸 수 없어요.',
  );
  expect(claude.queryByTestId('anthropic-api-notice')).toBeNull();
  await claude.unmount();
  const gemini = await renderCard('gemini-api');
  expect(gemini.getByTestId('gemini-api-unsupported')).toHaveTextContent(
    '음성 대화, 공개 웹 검색에는 아직 쓸 수 없어요.',
  );
  expect(
    gemini.getAllByTestId('gemini-api-notice').map(n => n.props.children),
  ).toEqual([t('apiKeyCard.paidRegion'), t('apiKeyCard.freeTier')]);
  await gemini.unmount();
});

test('discloses photo, Claude search, and Gemini joint calendar caution and enforces grant matching', () => {
  const claude = buildOption('anthropic-api');
  const gemini = buildOption('gemini-api');
  const claudeDisclosure = disclosureFor(
    'conversation',
    claude.option,
    { web: Boolean(claude.provider.searchPublicWeb), medical: false },
    {
      calendarProviderId: gemini.descriptor.id,
      calendarRecipient: gemini.descriptor.recipient,
      calendarModel: gemini.model.id,
      isCurrent: () => true,
      alreadyApproved: async () => false,
      commit: async () => {},
    },
    true,
  )!;
  expect(claudeDisclosure.recipient).toBe('Anthropic Claude API');
  expect(claudeDisclosure.information).toContain('Anthropic API');
  expect(claudeDisclosure.information).toContain('공개 웹검색');
  expect(claudeDisclosure.information).toContain('Google Cloud API');
  expect(claudeDisclosure.vendorNotices).toEqual([
    t('apiKeyProvider.selectionFreeTier'),
  ]);
  const geminiDisclosure = disclosureFor(
    'conversation',
    gemini.option,
    { web: Boolean(gemini.provider.searchPublicWeb), medical: false },
    undefined,
    true,
  )!;
  expect(gemini.provider.searchPublicWeb).toBeUndefined();
  expect(geminiDisclosure.information).not.toContain('공개 웹검색');
  expect(geminiDisclosure.vendorNotices).toEqual([
    t('apiKeyProvider.selectionFreeTier'),
  ]);
  const permissions = settingsPermissionsForFeature(
    'conversation',
    claude.descriptor.id,
    { directPhoto: true },
  );
  expect(permissions).toContainEqual(directPhotoPermission);
  const identity = {
    providerId: claude.descriptor.id,
    modelId: claude.model.id,
    recipient: claude.descriptor.recipient,
    authorityGeneration: 'a'.repeat(64),
    credentialEpoch: 'b'.repeat(64),
  };
  const photoRequest = {
    operationRunId: 'op-1',
    providerId: claude.descriptor.id,
    modelId: claude.model.id,
    recipient: claude.descriptor.recipient,
    remoteProcessing: true,
    consentScope: directPhotoPermission,
    allowedScope: { sourceKinds: [] as const },
    payload: directPhotoScopePayload,
    signal: new AbortController().signal,
  };
  expect(
    settingsGrantCoversRequest(
      {
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity,
        permissions,
      },
      identity,
      SETTINGS_CONSENT_CATALOG_VERSION,
      photoRequest,
    ),
  ).toBe(true);
});

test('distinguishes Claude workspace-required HTTP 400 from disabled web search', async () => {
  const workspace = buildOption('anthropic-api', 400, {
    type: 'error',
    error: {
      type: 'invalid_request_error',
      message:
        'This API key is not scoped to a workspace, so requests must include the anthropic-workspace-id header.',
    },
  });
  await expect(
    workspace.provider.searchPublicWeb!({
      query: 'General public health information about: sleep.',
    }),
  ).resolves.toMatchObject({ ok: false, error: { code: 'invalid_request' } });
  const disabled = buildOption('anthropic-api', 400, {
    type: 'error',
    error: { type: 'invalid_request_error', message: 'web search disabled' },
  });
  const base = publicEvidenceFixture();
  const external = conversationExternalEvidence({
    selected: {
      ...base.selected,
      provider: disabled.provider,
      modelId: disabled.model.id,
      recipient: disabled.descriptor.recipient,
    } as never,
    consent: base.consent,
    queryConsent: { authorize: jest.fn(), invalidate: jest.fn() } as never,
    externalEvidence: { search: jest.fn() } as never,
    loadLocalData: async () => ({}) as never,
    researchInputs: {
      capture: jest.fn(),
      revalidate: jest.fn(async () => true),
      recordResearch: jest.fn(),
    } as never,
  });
  await external.tools
    .find(tool => tool.id === 'public-web-search')!
    .search(base.request, {} as never);
  expect(external.keySearchUnavailable).toBe(true);
  const outcome = await finishRagConversation({
    outcome: { status: 'answer', answer: '본문', citations: [] },
    publicSearch: { status: 'unavailable', keySearchUnavailable: true },
    retention: {
      finish: async (o: unknown) => ({ outcome: o, retained: true }),
    } as never,
    signal: new AbortController().signal,
    continuation: false,
  });
  expect(outcome).toMatchObject({
    status: 'answer',
    answer: expect.stringContaining(
      t('externalMedicalEvidence.publicSearchKeyUnavailable'),
    ),
  });
});
