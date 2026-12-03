import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { webReference } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  expectOverviewRejectsNonpersonalCitation,
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

test.each(['typed', 'identical legacy', 'inherited public evidence'] as const)(
  'Overview renders only the same committed %s protected original',
  async mode => {
    const f = await healthContextFixture();
    const previous = AppState.currentState;
    let unmount: (() => Promise<void>) | undefined;
    let dispose: (() => void) | undefined;
    AppState.currentState = 'active';
    const protect = installProtection();
    try {
      const { newStore, Screen, onOpenCitation, storage, database } =
        await openFixture(f);
      const { send, generate } = stockSender(
        f,
        mode === 'identical legacy',
        mode === 'inherited public evidence' ? [webReference] : [],
      );
      const store = newStore();
      dispose = store.dispose;
      const id = await store.attachExisting('selected', 0, now);
      ({ unmount } = await render(<Screen store={store} send={send} />));
      expect(screen.queryByText(answer.observations)).toBeNull();
      expect(generate).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(
          store.getSnapshot().sessions.find(row => row.id === id)?.busy,
        ).toBe(false),
      );
      const {
        items: [row],
      } = await storage.list('selected');
      const committed = row && (await storage.read(row.id));
      expect(committed?.answer).toContain(answer.observations);
      if (mode === 'inherited public evidence') {
        expect(
          committed?.sources.map(source => source.reference.sourceKind),
        ).toEqual(
          expect.arrayContaining(['personal_record', 'external_medical']),
        );
        expect(
          committed?.citations?.map(reference => reference.sourceKind),
        ).toEqual(['personal_record']);
      }
      expect(Boolean(committed?.possibilityOriginal)).toBe(mode === 'typed');
      expect(Boolean(committed?.possibilityOverviewOriginal)).toBe(
        mode === 'inherited public evidence',
      );
      if (mode === 'inherited public evidence') {
        expect(
          await storage.readPossibilityOriginal({
            artifactId: committed!.id,
            createdAt: now,
            lease: { id: 'selected', version: 0 },
            current: () => true,
            confirmProtected: async () => true,
          }),
        ).toBeNull();
      }
      if (mode === 'inherited public evidence')
        expectOverviewRejectsNonpersonalCitation(committed!);
      expect(send.mock.calls[0]?.[3]?.inputOrigin).toBe('shortcut');
      expect(send.mock.calls[0]?.[4]?.intent).toBe('possibilities');

      if (mode !== 'identical legacy')
        expect(await screen.findByText(answer.observations)).toBeTruthy();
      await unmount();
      store.dispose();
      const cold = newStore();
      dispose = cold.dispose;
      await cold.attachExisting('selected', 0, now);
      expect(
        cold
          .getSnapshot()
          .sessions.find(s => s.id === cold.getSnapshot().activeId)?.messages,
      ).toEqual([]);
      ({ unmount } = await render(<Screen store={cold} send={send} />));
      if (mode === 'identical legacy') {
        await screen.findByText(
          '저장한 질병 가능성 보고서를 불러오지 못했어요.',
        );
        expect(screen.queryByText(answer.observations)).toBeNull();
        expect(onOpenCitation).not.toHaveBeenCalled();
        return;
      }
      expect(await screen.findByText(answer.observations)).toBeTruthy();
      expect(screen.getByText(/현재 진단이나 새 분석이 아니며/)).toBeTruthy();
      await fireEvent.press(
        screen.getByTestId('generated-report-source-citation-0'),
      );
      expect(onOpenCitation).toHaveBeenCalledTimes(1);
      expect(onOpenCitation).toHaveBeenCalledWith(
        {
          target: {
            sessionId: 'selected',
            sessionVersion: 0,
            turnId: committed?.id,
            createdAt: now,
          },
          ordinal: 0,
        },
        expect.objectContaining({ kind: 'personal_record', ordinal: 0 }),
      );
      await act(async () => {
        protect.protect(false);
        protect.protect(true);
      });
      expect(screen.queryByText(answer.observations)).toBeNull();
      expect(
        screen.queryByTestId('generated-report-source-citation-0'),
      ).toBeNull();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(
        screen.getByText('저장한 질병 가능성 보고서를 불러오지 못했어요.'),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: '다시 확인' })).toBeNull();
      // Reenter with a new mounted read owner; unlocking the old one does not revive it.
      await unmount?.();
      ({ unmount } = await render(<Screen store={cold} send={send} />));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(generate).toHaveBeenCalledTimes(1);
      if (mode === 'inherited public evidence') {
        await unmount?.();
        unmount = undefined;
        const foreign = newStore();
        try {
          await storage.createSession(
            'unrelated',
            await storage.currentGeneration(),
          );
          await foreign.attachExisting('unrelated', 0, now);
          const mounted = await render(<Screen store={foreign} send={send} />);
          unmount = mounted.unmount;
          await screen.findByText(
            '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.',
          );
          expect(generate).toHaveBeenCalledTimes(1);
        } finally {
          await unmount?.();
          unmount = undefined;
          foreign.dispose();
        }
      }
      if (mode === 'inherited public evidence') {
        ({ unmount } = await render(<Screen store={cold} send={send} />));
        await screen.findByText(answer.observations);
      }
      await act(async () => {
        await createRecordRepository(database).delete(
          'health_observation',
          f.inside.id,
        );
      });
      expect(screen.queryByText(answer.observations)).toBeNull();
      expect(
        screen.queryByTestId('generated-report-source-citation-0'),
      ).toBeNull();
    } finally {
      await unmount?.();
      dispose?.();
      AppState.currentState = previous;
      f.close();
    }
  },
);

test('unattached, wrong and interrupted opening owners do not query or create', async () => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const protection = installProtection();
  let close: (() => Promise<void>) | undefined;
  let dispose: (() => void) | undefined;
  try {
    const { newStore, Screen, database, openDatabase, storage } =
      await openFixture(f);
    const store = newStore();
    dispose = store.dispose;
    const send = jest.fn();
    const view = await render(<Screen store={store} send={send} />);
    close = view.unmount;
    await fireEvent.press(screen.getByTestId('overview-create-possibility'));
    expect(openDatabase).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await storage.createSession('other', await storage.currentGeneration());
    let reply!: (value: typeof database) => void;
    const pending = new Promise<typeof database>(resolve => {
      reply = resolve;
    });
    openDatabase.mockReturnValueOnce(pending);
    await act(async () => {
      await store.attachExisting('selected', 0, now);
    });
    expect(openDatabase).toHaveBeenCalledTimes(1);
    await act(async () => {
      protection.protect(false);
      protection.protect(true);
      reply(database);
      await pending;
    });
    expect(protection.probe).not.toHaveBeenCalled();
    expect(screen.queryByText(answer.observations)).toBeNull();
    expect(
      screen.getByText('저장한 질병 가능성 보고서를 불러오지 못했어요.'),
    ).toBeTruthy();
    await act(async () => {
      await store.attachExisting('other', 0, now);
    });
    expect(
      await screen.findByText(
        '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(answer.observations)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await close?.();
    dispose?.();
    AppState.currentState = previous;
    f.close();
  }
});
