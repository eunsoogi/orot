import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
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
  'Overview renders only the same committed %s protected original and keeps it after an in-period deletion',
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
      if (mode !== 'typed') {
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
      expect(await screen.findByText(answer.observations)).toBeTruthy();
      // Shown as saved, with no note about when it was made.
      expect(screen.queryByText(/생성 당시 저장된/)).toBeNull();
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
      expect(screen.getByText(answer.observations)).toBeVisible();
      expect(
        screen.getByTestId('generated-report-source-citation-0'),
      ).toBeVisible();
      expect(generate).toHaveBeenCalledTimes(1);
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
          // #3150: another (model's) conversation shows the latest saved
          // report as a display only; its source chips stay with its owner.
          expect(await screen.findByText(answer.observations)).toBeVisible();
          expect(
            screen.queryByTestId('generated-report-source-citation-0'),
          ).toBeNull();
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
        // Product source deletion notifies after commit.
        notifyLocalSourceDeleted();
      });
      // #3142: a row that only falls inside the cited period keeps the
      // saved original on screen.
      expect(await screen.findByText(answer.observations)).toBeVisible();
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
      await screen.findByText(
        '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
      ),
    ).toBeVisible();
    await act(async () => {
      await store.attachExisting('other', 0, now);
    });
    expect(
      await screen.findByText(
        '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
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
