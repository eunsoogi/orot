import type { LanguageModelRequest } from '@orot/model-runtime';
import { protectedEncounterPageWire } from '@orot/provider-openai';
import { bindAppleEncounterPage } from '../../apple/encounterPageBinding';
import { testOnDeviceProvider } from '../../testSupport/testOnDeviceProvider';
import {
  localEncounterPageHandoff,
  sendsEncounterPagesThroughSelectedModel,
} from '../encounterPageRoutes';
import { encounterPageWire } from '../encounterPageWire';

test('only the stock on-device adapter carries a local encounter page handoff', () => {
  expect(localEncounterPageHandoff('apple-foundation-models')).toBe(
    bindAppleEncounterPage,
  );
  for (const id of [
    testOnDeviceProvider().id,
    'apple-private-cloud-compute',
    'chatgpt-plan:account',
    'anthropic-api',
  ])
    expect(localEncounterPageHandoff(id)).toBeUndefined();
});

test('keeps the exact selected-model page route for PCC and API-key vendors', () => {
  for (const id of [
    'apple-private-cloud-compute',
    'anthropic-api',
    'gemini-api',
  ])
    expect(sendsEncounterPagesThroughSelectedModel(id)).toBe(true);
  for (const id of [
    'apple-foundation-models',
    'chatgpt-plan:account',
    'test-remote-model',
    testOnDeviceProvider().id,
  ])
    expect(sendsEncounterPagesThroughSelectedModel(id)).toBe(false);
});

test('reads the same protected page wire as the adapter', () => {
  const page: LanguageModelRequest = {
    messages: [
      { role: 'system', content: 'instruction' },
      { role: 'user', content: 'transcript' },
      { role: 'user', content: 'citations' },
      { role: 'user', content: 'schema' },
    ],
  };
  expect(encounterPageWire(page)).toEqual(protectedEncounterPageWire(page));
  const generic: LanguageModelRequest = {
    messages: [{ role: 'user', content: 'hello' }],
  };
  expect(encounterPageWire(generic)).toBeUndefined();
});
