import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { t } from '../../../i18n';
import { ConversationMessage } from '../../../ragConversation/ConversationMessage';
import {
  preparePersonalSourceByResolver,
  type ResolveConversationToolSource,
} from '../../../ragConversation/personalToolSourceRoute';
import { conversationToolEventFixtures } from '../../../ragConversation/testSupport/conversationToolEventFixtures';
import { createColdConversationSourceResolvers } from '../coldConversationSourceResolvers';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import {
  expectLockedPress,
  expectOpenSourceStays,
} from '../testSupport/expectLockedPress';
import { lockedPhone } from '../testSupport/lockedPhone';
import { startSourceReaders } from '../testSupport/lockedSourceReaders';
import { seedVisitSources } from '../testSupport/lockedVisitSources';
import {
  createBoundToolSourceRoutes,
  registerLivePersonalLocation,
} from '../verifiedBoundToolRead';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  readIsolatedOverview: {},
}));
jest.setTimeout(30_000);

const { signal } = new AbortController();
const step = conversationToolEventFixtures[0]!;
const owner = {
  sessionId: 'session',
  sessionVersion: 0,
  requestId: 'request',
  operationRunId: step.operationRunId,
};
const web: EvidenceReference = {
  sourceKind: 'external_medical',
  sourceId: 'synthetic-web',
  sourceRevision: 'v1',
  evidenceId: 'synthetic-web',
  evidenceRevision: 'v1',
  locator: { kind: 'url', url: 'https://example.org/synthetic' },
  effectiveTime: null,
  reviewState: 'unknown',
};

const withHistoryEntry = (
  run: (f: {
    phone: ReturnType<typeof lockedPhone>;
    app: ReturnType<typeof startSourceReaders>;
    entry: EvidenceReference;
  }) => Promise<void>,
) =>
  withReopenableDatabase(async ({ filename, disconnect }) => {
    disconnect();
    await seedVisitSources(filename, { providerId: 'p', modelId: 'm' });
    const phone = lockedPhone();
    const app = startSourceReaders(filename);
    try {
      await run({ phone, app, entry: await app.history() });
    } finally {
      app.close();
      phone.restore();
    }
  });

/** The conversation after a restart reads its step again from the database. */
function reopened(app: ReturnType<typeof startSourceReaders>) {
  const routing = createColdConversationSourceResolvers();
  const stored = async () => (await app.history()) !== undefined;
  routing.register({
    owner,
    registry: app.registry,
    isCurrent: stored,
    toolSourceIsCurrent: stored,
  });
  return routing;
}

test('the sheet of a live tool step reads nothing while locked', () =>
  withHistoryEntry(async ({ phone, app, entry }) => {
    registerLivePersonalLocation(app.registry, entry);
    const { resolveToolSource } = createBoundToolSourceRoutes(app.registry);
    const { reference, read } =
      preparePersonalSourceByResolver.get(resolveToolSource)!(entry)!;
    const sheet = (
      <EvidenceSourceDetailScreen
        sheet
        reference={reference}
        readSource={(_reference, current) => read(current)}
        onBack={jest.fn()}
      />
    );
    await expectOpenSourceStays(phone, sheet);
    await expectLockedPress(phone, sheet);
  }));

test.each(['live', 'reopened'] as const)(
  'the row of a %s tool step says that the source could not be loaded',
  kind =>
    withHistoryEntry(async ({ phone, app, entry }) => {
      const cold = reopened(app);
      const live = createBoundToolSourceRoutes(app.registry);
      const open = jest.fn();
      const linkError = jest.fn();
      const view = await render(
        <ConversationMessage
          message={{
            id: 1,
            role: 'assistant',
            content: '',
            toolMessageId: owner.requestId,
            toolEvents: [{ ...step, sources: [entry] }],
            ...(kind === 'reopened' && { sourceOwner: owner }),
          }}
          onOpenSource={open}
          onLinkError={linkError}
          resolveColdToolSource={cold.resolveToolSource}
          resolveToolSource={live.resolveToolSource}
          toolSourceSessionId={owner.sessionId}
        />,
      );
      await fireEvent.press(
        screen.getByTestId(
          `rag-tool-event-${step.operationRunId}-${step.callId}-toggle`,
        ),
      );
      const press = () =>
        fireEvent.press(
          screen.getByRole('button', {
            name: new RegExp(`^${t('ragConversation.tool.openSource')}`, 'u'),
          }),
        );
      const failed = () =>
        screen.queryByText(t('aiFeatures.source.unavailable'));
      for (const refusing of [false, true])
        for (const during of [false, true]) {
          phone.refusing = refusing;
          if (!during) await phone.lock();
          phone.reads = 0;
          if (during) phone.lockAtRead = 1;
          await press();
          await waitFor(() => expect(failed()).toBeVisible());
          if (during) expect(phone.lockAtRead).toBeUndefined();
          else expect(phone.reads).toBe(0);
          expect(open).not.toHaveBeenCalled();
          await phone.unlock();
          await press();
          await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
          expect(failed()).toBeNull();
          open.mockClear();
        }
      expect(linkError).not.toHaveBeenCalled();
      await view.unmount();
    }),
);

test('a source of a reopened tool step stays open and is closed while locked', () =>
  withHistoryEntry(async ({ phone, app, entry }) => {
    const { readSource } = reopened(app);
    const source = (
      <EvidenceSourceDetailScreen
        reference={entry}
        sourceOwner={owner}
        readSource={app.readSource}
        readColdSource={readSource}
        onBack={jest.fn()}
      />
    );
    await expectOpenSourceStays(phone, source);
    await expectLockedPress(phone, source);
  }));

test('a web result opens while locked, alone and inside a tool step', () =>
  withHistoryEntry(async ({ phone, app }) => {
    const { registry, readSource } = app;
    const alias = registry.add({
      reference: web,
      content: '',
      validate: async () => true,
      readSource: async () => ({
        status: 'available',
        document: { sourceKind: 'personal_record', records: [] },
      }),
    });
    jest.spyOn(registry, 'resolveToolSource').mockResolvedValue(web);
    const scope: Parameters<ResolveConversationToolSource>[2] = {
      ...owner,
      callId: step.callId,
    };
    const cold = createColdConversationSourceResolvers();
    cold.register({
      owner,
      registry,
      isCurrent: async () => true,
      toolSourceIsCurrent: async () => true,
    });
    await phone.lock();
    await expect(readSource(alias, signal)).resolves.toMatchObject({
      status: 'available',
    });
    await expect(
      createBoundToolSourceRoutes(registry).resolveToolSource(
        web,
        signal,
        scope,
      ),
    ).resolves.toBe(web);
    await expect(
      cold.resolveToolSource(owner, web, signal, scope),
    ).resolves.toBe(web);
  }));
