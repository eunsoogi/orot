import { mockKeychain } from '../apiKey/testSupport/mockApiKeychain';
import { featureResponsesProcessingOptions } from '../testSupport/featurePhotoProcessingOptions';
import { providerProcessingLocation } from '@orot/model-runtime';
import type { AppleAvailabilityStatus } from '@orot/provider-apple';
import { calendarDecisionsModel } from '@orot/provider-openai';
import { readySelection } from '../../aiFeatures/integration/selectedAiProviderResolution';
import { createCalendarDecisionsOption } from '../calendarDecisions/calendarDecisionsAdapter';
import { unavailablePrivateCloudComputeVoiceOption } from '../selection/unavailablePrivateCloudComputeVoiceOption';
import { VoiceSettingsUnavailablePccOption } from '../../voiceSettings/VoiceSettingsUnavailablePccOption';
import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from '../apple';
import { apiKeyCredentialStore } from '../apiKey/apiKeyCredentialStore';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
  syntheticGeminiCatalogModel,
} from '../apiKey/testSupport/syntheticApiHttp';
import { apiKeyProviders } from '../apiKey/apiKeyProviderRegistry';
import {
  loadApiKeyCatalogOptions,
  loadApiKeySelectionOptions,
  savedApiKeySelectionOption,
} from '../apiKey/apiKeySelectionOptions';
import {
  createChatGPTSelectionOptions,
  loadAppleSelectionOption,
} from '../selection/options';
import { loadPrivateCloudComputeOption } from '../selection/privateCloudCompute';
import type { ProviderSelectionOption } from '../selection/types';

// The app's TS target is React Native; these narrow declarations describe Jest's host-only readback.
declare const __dirname: string;
type DirectoryEntry = { readonly name: string; isDirectory(): boolean };
const { readdirSync, readFileSync } = require('node:fs') as {
  readdirSync(
    path: string,
    options: { withFileTypes: true },
  ): readonly DirectoryEntry[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join, relative } = require('node:path') as {
  join(...parts: string[]): string;
  relative(from: string, to: string): string;
};
/**
 * Selection derives `remoteProcessing` from an option's `privacyBoundary`, and
 * on-device consent trusts that value. Every option the selection layer can build
 * must therefore agree with the processing location its adapter declares. The
 * inventory below lists every source site that writes `privacyBoundary` into an
 * object; a new site fails until it is enumerated here or explained.
 */
const enumeratedSites: Readonly<Record<string, number>> = {
  'providers/selection/options.ts': 3,
  'providers/selection/privateCloudCompute.ts': 1,
  'providers/apiKey/apiKeySelectionOptions.ts': 1,
  'providers/apiKey/savedApiKeySelectionOption.ts': 1,
  'providers/calendarDecisions/calendarDecisionsAdapter.ts': 1,
  'providers/calendarDecisions/mealPhotoDecisionsAdapter.ts': 1,
  'providers/openAiResponses/openAiResponsesMenuAdapter.ts': 1,
  'providers/openAiResponses/openAiResponsesConversationOptions.ts': 1,
  'providers/apiKey/closedDecisions/calendarOption.ts': 1,
  'providers/apiKey/closedDecisions/dietPhotoAdapter.ts': 1,
  'providers/selection/unavailablePrivateCloudComputeVoiceOption.ts': 1,
};
/** Sites that copy an existing option's value or describe no model adapter. */
const explainedSites: Readonly<Record<string, number>> = {
  // Forwards `option.privacyBoundary` of an already built option.
  'aiFeatures/integration/conversationModelPhotoInput.ts': 1,
  // Forwards `result.option.privacyBoundary` of the resolved selection.
  'aiFeatures/integration/nextVisitQuestionsRoutePresentation.ts': 1,
  // Forwards `selected.option.privacyBoundary` to the selected-file disclosure check.
  'aiFeatures/integration/sendConversationSelectedFile.ts': 1,
  // Describes the call's own consented voice transport to the save path as always remote.
  'voiceConversation/runLiveStoredSave.ts': 1,
  // Voice consent input for a voice transport, not a language model option.
  'voiceSettings/useVoiceConsentSave.ts': 1,
  // Native UI test probe that builds a synthetic selection, not a selectable option.
  'encounterReview/NativeReviewProbe.tsx': 1,
};

const ts = require('typescript') as typeof import('typescript');

/**
 * Counts object literal properties named `privacyBoundary`, not type members:
 * `privacyBoundary: value`, the shorthand `{ privacyBoundary }` and a quoted or
 * computed string name all write the field.
 */
function objectLiteralBoundaries(file: string, source: string): number {
  if (!source.includes('privacyBoundary')) return 0;
  let count = 0;
  const visit = (node: import('typescript').Node) => {
    if (
      (ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node)) &&
      ts.isObjectLiteralExpression(node.parent) &&
      node.name.getText().replace(/['"`[\]\s]/g, '') === 'privacyBoundary'
    )
      count += 1;
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return count;
}

const sourceRoot = join(__dirname, '..', '..');
const skipped = /(^|\/)(__tests__|__fixtures__|testSupport|testing)$/;

function optionSites(directory: string, found: Record<string, number>) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const file = relative(sourceRoot, path);
    if (entry.isDirectory()) {
      if (!skipped.test(file)) optionSites(path, found);
      continue;
    }
    if (
      !/\.tsx?$/.test(entry.name) ||
      /(\.test|Fixtures?|TestSupport)\.tsx?$/.test(entry.name)
    )
      continue;
    const count = objectLiteralBoundaries(file, readFileSync(path, 'utf8'));
    if (count) found[file] = count;
  }
  return found;
}

const appleStatuses = Object.keys({
  available: true,
  disabled: true,
  modelNotReady: true,
  unavailable: true,
  unsupportedDevice: true,
  unsupportedLanguage: true,
  unsupportedOS: true,
  entitlementRequired: true,
  quotaExceeded: true,
} satisfies Record<AppleAvailabilityStatus, true>) as AppleAvailabilityStatus[];

async function everySelectableOption(): Promise<ProviderSelectionOption[]> {
  const options: ProviderSelectionOption[] = [];
  const local = jest.spyOn(appleFoundationModelsProvider, 'getAvailability');
  const pcc = jest.spyOn(applePrivateCloudComputeProvider, 'getAvailability');
  for (const status of appleStatuses) {
    local.mockResolvedValue({ status });
    pcc.mockResolvedValue({ status });
    options.push(
      await loadAppleSelectionOption(),
      await loadPrivateCloudComputeOption(),
    );
  }
  local.mockRejectedValue(new Error('synthetic availability failure'));
  pcc.mockRejectedValue(new Error('synthetic availability failure'));
  options.push(
    await loadAppleSelectionOption(),
    await loadPrivateCloudComputeOption(),
  );
  const models = ['alpha', 'beta'].map(slug => ({ slug, displayName: slug }));
  for (const account of ['client-a', 'client-b'])
    options.push(...createChatGPTSelectionOptions(account, models));
  const catalogs = {
    'anthropic-api': { data: [syntheticAnthropicModel('claude-synthetic')] },
    'gemini-api': { models: [syntheticGeminiCatalogModel()] },
  };
  for (const descriptor of apiKeyProviders) {
    await apiKeyCredentialStore(descriptor).saveKey('synthetic-key');
    const http = syntheticApiHttp({
      status: 200,
      json: catalogs[descriptor.id],
    });
    const fresh = await loadApiKeyCatalogOptions(descriptor, {
      explicitRefreshProvider: descriptor.id,
      transport: http.transport,
    });
    expect(fresh.state).toEqual({ status: 'ready' });
    expect(http.requests.map(request => request.method)).toEqual(['GET']);
  }
  const reopen = syntheticApiHttp();
  const loaded = await loadApiKeySelectionOptions({
    transport: reopen.transport,
  });
  expect(reopen.requests).toHaveLength(0);
  expect(new Set(loaded.options.map(option => option.provider.id))).toEqual(
    new Set(apiKeyProviders.map(descriptor => descriptor.id)),
  );
  options.push(...loaded.options);
  for (const descriptor of apiKeyProviders)
    for (const states of [
      undefined,
      { [descriptor.id]: { status: 'failed', kind: 'offline' } },
    ])
      options.push(
        savedApiKeySelectionOption(
          { providerId: descriptor.id, modelId: 'synthetic-model' },
          states as never,
        )!,
      );
  options.push(
    createCalendarDecisionsOption(calendarDecisionsModel, 0),
    createCalendarDecisionsOption('unlisted-model', -1),
    VoiceSettingsUnavailablePccOption().props.option as ProviderSelectionOption,
    unavailablePrivateCloudComputeVoiceOption(),
  );
  options.push(...(await featureResponsesProcessingOptions()));
  return options;
}

afterEach(() => {
  mockKeychain.items.clear();
  jest.restoreAllMocks();
});

it('counts every object literal form that writes a privacy boundary', () => {
  const count = (source: string) => objectLiteralBoundaries('x.ts', source);
  expect(count("const a = { privacyBoundary: 'on-device' };")).toBe(1);
  expect(count('const a = { ...base, privacyBoundary };')).toBe(1);
  expect(
    count("const a = { 'privacyBoundary': b, ['privacyBoundary']: c };"),
  ).toBe(2);
  expect(
    count('type A = { privacyBoundary: string }; a.privacyBoundary;'),
  ).toBe(0);
});

it('enumerates or explains every source site that sets a privacy boundary', () => {
  expect(optionSites(sourceRoot, {})).toEqual({
    ...enumeratedSites,
    ...explainedSites,
  });
});

it('matches each selectable option to its adapter processing location', async () => {
  const options = await everySelectableOption();
  let ready = 0;
  for (const option of options) {
    const location = providerProcessingLocation(option.provider.capabilities);
    expect(option.privacyBoundary).toBe(
      location === 'remote' ? 'selected-context-remote' : 'on-device',
    );
    const resolved = readySelection(
      { providerId: option.provider.id, modelId: option.modelId },
      [option],
    );
    if (resolved.status === 'ready') {
      ready += 1;
      expect(resolved.remoteProcessing).toBe(location === 'remote');
    }
  }
  expect(ready).toBeGreaterThan(0);
});
