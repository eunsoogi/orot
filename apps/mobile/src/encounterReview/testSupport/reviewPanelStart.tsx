import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { providerFailure, providerSuccess } from '@orot/model-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import { resolveSettingsConsentOwner } from '../../agent/execution/settingsConsentOwner';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { createConsentAuthority } from '../../agent/execution/consentAuthority';
import { finishConsentReset } from '../../agent/execution/consentRevision';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../agent/execution/settingsConsentCatalog';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { EncounterReviewPanel } from '../EncounterReviewPanel';
import { reviewCopy } from '../strings';
import { harness, recordingId } from './longReviewHarness';
import { installSelectedPlanPageBridge } from './selectedPlanPageBridge';

export type Lane = 'local' | 'pcc' | 'plan' | 'api-0';
export const lanes: readonly Lane[] = ['local', 'pcc', 'plan', 'api-0'];
/** The longest short recording and the shortest long one. */
export const lengths = [8, 9] as const;
type Answer = Awaited<ReturnType<LanguageModelProvider['generate']>>;
type Reply = (call: number, normal: () => Promise<Answer>) => Promise<Answer>;

const generation = 'a'.repeat(64);
const epoch = 'b'.repeat(64);
const answer = (text: string): Answer =>
  providerSuccess({ text, toolCalls: [], finishReason: 'complete' });
export const requestFails = async (): Promise<Answer> =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'Synthetic network failure.',
    retryable: true,
  });
export const unreadable = async () => answer('not json');
const candidate = (segmentId: string, text: string) => {
  const evidence = [
    { segmentId, startOffset: 0, endOffset: text.length, quote: text },
  ];
  const candidates = [{ kind: 'plan', speaker: 'unknown', text, evidence }];
  return answer(
    JSON.stringify({
      type: 'result',
      value: { candidates },
      citations: [segmentId],
    }),
  );
};
/** Readable, but it quotes text that the recording does not have. */
export const wrongQuote = async () =>
  candidate(recordingId + ':segment-0:r1', 'zzz');

export const expectStatus = (status: keyof typeof reviewCopy) =>
  expect(screen.getByTestId('encounter-status')).toHaveTextContent(
    reviewCopy[status],
  );
export const buttons = () =>
  screen
    .queryAllByTestId(/^encounter-(start|restore|save|deny|cancel)$/)
    .map(({ props }) => [props.testID, !!props.accessibilityState?.disabled]);
const settled = () =>
  waitFor(() => {
    for (const busy of ['loading', 'running', 'saving'] as const)
      expect(screen.getByTestId('encounter-status')).not.toHaveTextContent(
        reviewCopy[busy],
      );
  });

/** Mounts the app's panel, service and permission checks. Only the model answer
 * and the saved credential, permission and selection are synthetic. */
export async function openReviewPanel(
  lane: Lane,
  count: number,
  options: {
    readonly issuer?: 'missing' | 'not-ready' | 'refuses';
    readonly credential?: 'missing' | 'unreadable';
    readonly authority?: 'revoked' | 'suspended';
    readonly grant?: 'missing' | 'other-credential';
  } = {},
) {
  const review = await harness(count, lane);
  let credentialCurrent = true;
  const credentialListeners = new Set<() => void>();
  const remote = lane === 'plan' || lane === 'api-0';
  jest
    .mocked(settingsConsentCredential)
    .mockReset()
    .mockImplementation(async () => {
      if (remote && options.credential === 'missing') return null;
      if (remote && options.credential === 'unreadable')
        throw new Error('Synthetic Keychain failure.');
      return {
        epoch,
        isCurrent: () => credentialCurrent,
        subscribe(listener) {
          credentialListeners.add(listener);
          return () => credentialListeners.delete(listener);
        },
      };
    });
  let stored: unknown = {
    version: 1,
    generation,
    status: options.authority ?? 'active',
  };
  const authority = createConsentAuthority(
    {
      read: async () => stored,
      write: async value => {
        stored = value;
      },
    },
    () => 'c'.repeat(64),
  );
  jest.mocked(settingsConsentAuthority).mockReturnValue(authority);
  const readGrant = async () =>
    options.grant === 'missing'
      ? null
      : {
          version: 1 as const,
          catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
          identity: {
            ...review.choice,
            recipient: 'synthetic-recipient',
            credentialEpoch: options.grant ? 'd'.repeat(64) : epoch,
            authorityGeneration: generation,
          },
          permissions: settingsPermissionsForFeature(
            'conversation',
            review.choice.providerId,
          ).filter(({ purpose }) => purpose === 'encounter_transcript_review'),
        };
  const resolved = await resolveSelectedAiProvider();
  if (resolved.status !== 'ready') throw new Error('Synthetic model missing.');
  // As in the app, only the on-device model has its own selection witness.
  const { onDeviceSelectionWitness, ...ready } = resolved;
  jest
    .mocked(resolveSelectedAiProvider)
    .mockResolvedValue(
      lane === 'local' ? { ...ready, onDeviceSelectionWitness } : ready,
    );

  let sends = 0;
  let reply: Reply = (_, normal) => normal();
  const send = (normal: () => Promise<Answer>) => reply(sends++, normal);
  const ordinary = review.ordinaryGenerate.getMockImplementation()!;
  review.ordinaryGenerate.mockImplementation(request =>
    send(async () =>
      lane === 'plan'
        ? candidate(review.final.id, review.final.text)
        : ordinary(request),
    ),
  );
  const prepare = review.prepare.getMockImplementation()!;
  review.prepare.mockImplementation(async (entry, signal) => {
    if (options.issuer === 'refuses') return null;
    const page = await prepare(entry, signal);
    return {
      cancel() {},
      admitAndSubmit: () => ({
        stop() {},
        terminal: send(async () => {
          const terminal = await (await page!.admitAndSubmit())!.terminal;
          return answer(terminal!.text);
        }).then(result => (result.ok ? { text: result.value.text } : null)),
      }),
    };
  });
  const restoreBridge = installSelectedPlanPageBridge(
    review.prepare,
    options.issuer !== 'not-ready',
  );
  if (options.issuer === 'missing')
    delete NativeModules.OrotSelectedEncounterPageOwner;
  const appStates = jest.spyOn(AppState, 'addEventListener');
  const mount = async () => {
    const view = await render(
      <SettingsConsentReadServicesContext.Provider
        value={{ resolveOwner: resolveSettingsConsentOwner, readGrant }}
      >
        <EncounterReviewPanel
          sourceId={recordingId}
          disabled={false}
          onInteractionChange={() => undefined}
        />
      </SettingsConsentReadServicesContext.Provider>,
    );
    await settled();
    return view;
  };
  let view = await mount();
  return {
    ...review,
    authority,
    sends: () => sends,
    answerWith(next: Reply) {
      reply = next;
    },
    changeCredential() {
      credentialCurrent = false;
      credentialListeners.forEach(listener => listener());
    },
    async press(id: 'start' | 'save') {
      await fireEvent.press(screen.getByTestId('encounter-' + id));
      await settled();
    },
    async reopen() {
      await view.unmount();
      view = await mount();
    },
    /** The app leaves, the device locks and unlocks, and the app returns. */
    leaveAndReturn: () =>
      act(async () => {
        const change = (state: 'inactive' | 'background' | 'active') =>
          appStates.mock.calls.forEach(
            ([type, listener]) => type === 'change' && listener(state),
          );
        change('inactive');
        change('background');
        for (const available of [false, true])
          review.listeners.forEach(listener =>
            listener({ kind: 'protectedData', available }),
          );
        change('active');
      }),
    async close() {
      await view.unmount();
      restoreBridge();
      finishConsentReset();
      review.controller.dispose();
    },
  };
}
