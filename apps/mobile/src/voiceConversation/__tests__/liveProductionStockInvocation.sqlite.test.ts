import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
} from '@orot/agent-runtime';
import { waitFor } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import * as stock from '../ownedLiveConversationInvocation';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import type { LiveCommonConversationPort } from '../liveCommonConversationRun';
import { isLiveSaveTool } from '../liveSaveCatalog';
import { fixture } from '../testSupport/liveResponsesProtectedFixture';
import { witness } from '../testSupport/fakeLiveCommonNative';
import {
  liveCommonCatalog,
  liveOutsideConsentResult,
} from '../liveConversationReadCatalog';
import { conversationReadDeclarations } from '../../conversationTools/conversationReadDeclarations';

jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: () => ({
    authorize: () => Promise.resolve('renewal_required'),
  }),
}));

type Input = Parameters<typeof createLiveCommonHealthPort>[0];

test.each(['valid', 'valid-v4', 'changed', 'deny', 'retire'] as const)(
  'native-owned V3 enters the shared Chat binder only with the exact attestation (%s)',
  async mode => {
    const data = await fixture();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const actual = stock.bindOwnedLiveConversationInvocation;
    const bound = jest.spyOn(stock, 'bindOwnedLiveConversationInvocation');
    if (mode === 'changed')
      bound.mockImplementation(input => {
        const invocation = actual(input);
        if (!invocation) return;
        return {
          ...invocation,
          tools: invocation.tools.map(tool => ({
            ...tool,
            description: 'Changed',
          })),
        };
      });
    // Both versions register the same tools; V3 results cover health alone.
    const policy = mode === 'valid-v4' ? 'common-tools-v4' : 'common-tools-v3';
    const registration = canonicalLiveCommonRegistration({
      ...witness,
      policy,
    });
    const owner = {
      callId: 'owned-call',
      sessionId: 'native-session',
      delegationId: 'owned-delegation',
      responseId: 'completed-response',
      socketEpoch: 'native-socket',
    };
    const call = {
      ...owner,
      challengeId: 'challenge',
      toolCallId: 'function-call',
      name: 'local-health-context',
      args: '{"topics":["measurements"],"days":7}',
    };
    const accepted = jest.fn<
      void,
      Parameters<Parameters<LiveCommonConversationPort['subscribe']>[1]>
    >();
    const native = {
      challenge: (candidate: typeof call) => candidate === call,
      attestTurn: jest.fn(() => true),
      subscribe: jest.fn<
        ReturnType<Input['native']['subscribe']>,
        Parameters<Input['native']['subscribe']>
      >((_id, _registration, acceptsArguments, onBatch) => {
        if (acceptsArguments(call.name, call.args))
          onBatch({ owner, calls: [call] });
        return () => {};
      }),
    } as unknown as Input['native'];
    const diagnostic = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    let owns = true;
    let finishProtection!: (available: boolean) => void;
    const nativeProtection = new Promise<boolean>(resolve => {
      finishProtection = resolve;
    });
    const protectedDataAvailable = jest.fn(() => nativeProtection);
    const openData = jest.fn(data.openData);
    try {
      const port = createLiveCommonHealthPort({
        native,
        registration,
        settings: {
          kind: 'active',
          commonToolsPolicy: policy,
          current: () => true,
        } as Input['settings'],
        current: () => owns,
        toolOwnerCurrent: () => true,
        protectedDataAvailable,
        openData,
      });
      const detach = port.subscribe(owner.callId, accepted);
      try {
        expect(protectedDataAvailable).toHaveBeenCalledTimes(1);
        expect(report).not.toHaveBeenCalled();
        expect(openData).not.toHaveBeenCalled();
        if (mode === 'retire') owns = false;
        finishProtection(mode !== 'deny');
        await nativeProtection;
        if (mode === 'deny' || mode === 'retire') {
          expect(report).not.toHaveBeenCalled();
          expect(openData).not.toHaveBeenCalled();
          expect(bound).not.toHaveBeenCalled();
          expect(accepted).not.toHaveBeenCalled();
          return;
        }
        await waitFor(() => expect(bound).toHaveBeenCalledTimes(1));
        expect(report.mock.calls.map(([, stage]) => stage)).toEqual([
          'owner_reproof',
          'data_open',
        ]);
        if (mode === 'changed') {
          expect(accepted).not.toHaveBeenCalled();
        } else {
          expect(accepted).toHaveBeenCalledTimes(1);
          expect(
            accepted.mock.calls[0]?.[0].workflow.tools.map(tool => tool.id),
          ).toEqual(
            registration.tools
              .map(tool => tool.name)
              .filter(name => !isLiveSaveTool(name)),
          );
          expect(registration.tools).toHaveLength(19);
          {
            // Drift: the generated Live reads equal the stock Chat tools.
            const reads = accepted.mock.calls[0]![0].workflow.tools.slice(1);
            expect(
              createLiveToolManifest(
                reads.map(conversationNativeToolDefinition),
              )?.declarations,
            ).toEqual(
              conversationReadDeclarations.map(
                ({ sourceKind: _kind, ...wire }) => wire,
              ),
            );
            expect(reads.map(tool => tool.sourceKind)).toEqual(
              conversationReadDeclarations.map(read => read.sourceKind),
            );
          }
        }
      } finally {
        detach();
      }
    } finally {
      NativeModules.OrotProviderDiagnostics = diagnostic;
      AppState.currentState = phase;
      bound.mockRestore();
      data.close();
    }
  },
);

test('v3 admits every read call and only its outside-consent result', () => {
  const args = (name: string) =>
    name.startsWith('artifact-')
      ? '{"evidenceId":"synthetic-evidence"}'
      : '{"query":"sleep"}';
  const v3 = liveCommonCatalog('common-tools-v3');
  const v4 = liveCommonCatalog('common-tools-v4');
  expect(v3.manifest.tools).toEqual(v4.manifest.tools);
  for (const { name } of conversationReadDeclarations) {
    const item = { evidenceId: 'e1', evidenceRevision: 'r1', content: 'x' };
    const read = JSON.stringify({ tool: name, items: [item], complete: true });
    const refused = liveOutsideConsentResult(name);
    expect(v3.acceptsArguments(name, args(name))).toBe(true);
    expect(v4.acceptsArguments(name, args(name))).toBe(true);
    expect(v3.acceptsResult(name, refused)).toBe(true);
    expect(v3.acceptsResult(name, read)).toBe(false);
    expect(v4.acceptsResult(name, read)).toBe(true);
    expect(v4.acceptsResult(name, refused)).toBe(false);
  }
});
