import { providerSuccess } from '@orot/model-runtime';
import { runOwnedLiveGraphTool } from '@orot/agent-runtime';
import { publicResponse } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import {
  staySilent,
  throughSilence,
  useVirtualTime,
} from '../../aiFeatures/integration/testSupport/silentReply';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { loadLiveResponsesSettings } from '../../voiceSettings/liveResponsesSettings';
import { liveResponsesCommonToolsV5Permissions } from '../../voiceSettings/liveResponsesSettingsIdentity';
import { prepareLiveConversationSearch } from '../liveConversationSearch';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import type { LiveCommonConversationPort } from '../liveCommonConversationRun';
import { witness } from '../testSupport/fakeLiveCommonNative';
import { searchFixture } from '../testSupport/liveConversationSearchFixture';
import { fixture } from '../testSupport/liveResponsesProtectedFixture';
import {
  registeredLiveConversationTools,
  searchGatedLiveConversationTools,
} from '../liveConversationToolPolicy';

jest.mock('../../storage/settingsConsentRepository');
jest.mock('../../voiceSettings/liveResponsesSettings');

const [web, medical] = searchGatedLiveConversationTools;
const v5 = {
  ...witness,
  policy: 'common-tools-v5',
} as const;

test.each([
  [false, false, []],
  [true, false, [web]],
  [false, true, [medical]],
  [true, true, [web, medical]],
] as const)(
  'registers the v5 search grant intersection (%s, %s)',
  async (allowWeb, allowMedical, expected) => {
    const f = searchFixture({ web: allowWeb, medical: allowMedical });
    const names = async (
      policy: typeof v5.policy | typeof witness.policy | 'common-tools-v3',
    ) => {
      const search = await prepareLiveConversationSearch(
        policy,
        () => true,
        f.deps,
      );
      return canonicalLiveCommonRegistration(
        { ...witness, policy },
        search?.tools.map(tool => tool.id),
      ).tools.map(tool => tool.name);
    };
    expect(await names('common-tools-v3')).toEqual(['local-health-context']);
    expect(await names('common-tools-v4')).toEqual(
      registeredLiveConversationTools,
    );
    expect(await names('common-tools-v5')).toEqual([
      ...registeredLiveConversationTools,
      ...expected,
    ]);
    expect(
      await prepareLiveConversationSearch(v5.policy, () => false, f.deps),
    ).toBeUndefined();
    expect(f.deps.resolveSelection).not.toHaveBeenCalled();
    expect(f.search).not.toHaveBeenCalled();
    expect(f.literature).not.toHaveBeenCalled();
  },
);

const owner = {
  callId: 'call',
  sessionId: 'session',
  delegationId: 'turn',
  responseId: 'response',
  socketEpoch: 'socket',
};

test.each([
  [web, 'authorized', 1, 1],
  [medical, 'authorized', 1, 1],
  [web, 'silent-for-ten-minutes', 1, 1],
  [web, 'unset', 0, 0],
  [medical, 'unset', 0, 0],
  [web, 'service-revoked', 0, 0],
  [medical, 'service-revoked', 0, 0],
  [web, 'recipient-changed', 0, 0],
  [medical, 'recipient-changed', 0, 0],
  [web, 'private-input', 0, 0],
  [medical, 'private-input', 0, 0],
  [web, 'live-revoked-after-search', 1, 0],
  [web, 'live-revoked-before-settlement', 1, 0],
] as const)(
  '%s %s fences service requests and Live settlement',
  async (name, scenario, requests, results) => {
    const f = searchFixture({
      web: scenario !== 'unset',
      medical: scenario !== 'unset',
    });
    const data = await fixture();
    const signal = new AbortController().signal;
    const call = {
      ...owner,
      name: name!,
      challengeId: 'challenge',
      toolCallId: 'tool',
      args:
        scenario === 'private-input'
          ? '{"topics":["synthetic patient record"],"transcript":"synthetic private text"}'
          : '{"topics":["sleep"]}',
    };
    if (scenario === 'silent-for-ten-minutes') {
      useVirtualTime();
      f.search.mockImplementationOnce(async () => {
        await staySilent('first', 'first');
        return providerSuccess(publicResponse);
      });
    }
    type Input = Parameters<typeof createLiveCommonHealthPort>[0];
    let enabled = true;
    const current = () => enabled;
    if (scenario === 'live-revoked-after-search')
      f.search.mockImplementationOnce(async () => {
        enabled = false;
        return providerSuccess(publicResponse);
      });
    const settings: Input['settings'] = {
      kind: 'active',
      commonToolsPolicy: 'common-tools-v5',
      credentialEpoch: v5.credentialEpoch,
      nativeGrant: {
        backendModel: 'gpt-6-sol',
        generation: v5.generation,
        grantID: v5.grantID,
      },
      current,
      subscribe: () => () => {},
    };
    jest
      .mocked(loadLiveResponsesSettings)
      .mockImplementation(async () =>
        current() ? settings : { kind: 'unavailable' },
      );
    jest.mocked(settingsConsentRepository).mockResolvedValue({
      read: async () => ({
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity: {
          providerId: 'openai-live-responses',
          recipient: 'OpenAI Responses (Live)',
          modelId: v5.backendModel,
          authorityGeneration: v5.generation,
          credentialEpoch: v5.credentialEpoch,
        },
        permissions: liveResponsesCommonToolsV5Permissions,
      }),
    } as unknown as Awaited<ReturnType<typeof settingsConsentRepository>>);
    const search = await prepareLiveConversationSearch(
      v5.policy,
      current,
      f.deps,
    );
    const registration = canonicalLiveCommonRegistration(
      v5,
      search?.tools.map(tool => tool.id),
    );
    if (scenario === 'service-revoked') f.deny();
    if (scenario === 'recipient-changed') f.changeRecipient();
    let observe!: Parameters<Input['native']['subscribe']>[3];
    let accepts!: Parameters<Input['native']['subscribe']>[2];
    const claim = jest.fn(() => () => {});
    const settle = jest.fn(
      async (_call: unknown, _bytes: string | null) => true,
    );
    const native: Input['native'] = {
      subscribe(_id, _registration, acceptsArguments, accept) {
        accepts = acceptsArguments;
        observe = accept;
        return () => {};
      },
      challenge: () => true,
      attestTurn: () => true,
      claim,
      settle,
      readWitness: async () => v5,
    };
    const port = createLiveCommonHealthPort({
      native,
      registration,
      search,
      settings,
      current,
      toolOwnerCurrent: current,
      protectedDataAvailable: async () => true,
      openData: data.openData,
    });
    type Turn = Parameters<
      Parameters<LiveCommonConversationPort['subscribe']>[1]
    >[0];
    let acceptTurn!: (turn: Turn) => void;
    const accepted = new Promise<Turn>(resolve => {
      acceptTurn = resolve;
    });
    const detach = port.subscribe(owner.callId, acceptTurn);
    try {
      const registered = registration.tools.some(
        tool => tool.name === call.name,
      );
      const valid = accepts(call.name, call.args);
      expect(valid && registered).toBe(
        scenario !== 'private-input' && scenario !== 'unset',
      );
      if (registered && valid) {
        observe({ owner, calls: [call] });
        const turn = await accepted;
        const run = runOwnedLiveGraphTool({ ...turn, signal, current });
        const result = await (scenario === 'silent-for-ten-minutes'
          ? throughSilence(run)
          : run);
        const approval =
          result && (await port.prepareSettlement(result, signal));
        if (scenario === 'live-revoked-before-settlement') {
          expect(approval?.remoteCurrent()).toBe(true);
          enabled = false;
          expect(approval?.remoteCurrent()).toBe(false);
        }
        if (approval) await approval.settle(current);
      }
      expect(f.search).toHaveBeenCalledTimes(name === web ? requests : 0);
      expect(f.literature).toHaveBeenCalledTimes(
        name === medical ? requests : 0,
      );
      expect(claim).toHaveBeenCalledTimes(results);
      expect(settle).toHaveBeenCalledTimes(results);
      expect(data.read).not.toHaveBeenCalled();
      if (results)
        expect(JSON.parse(settle.mock.calls[0]![1]!)).toMatchObject({
          tool: name,
          items: [
            {
              content: expect.stringContaining(
                name === web ? publicResponse.text : 'Synthetic study',
              ),
            },
          ],
        });
      if (requests)
        expect(
          JSON.stringify((name === web ? f.search : f.literature).mock.calls),
        ).toMatch(/sleep/);
      if (scenario === 'service-revoked' || scenario === 'recipient-changed')
        expect(f.resolveOwner).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
      detach();
      data.close();
    }
  },
);
