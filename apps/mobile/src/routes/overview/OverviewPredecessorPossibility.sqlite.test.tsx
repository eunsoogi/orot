import '../../../test-support/mocks/conversationExecution';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { readConversationReportEvidence } from '../../generatedReports/conversationReportEvidence';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

registerOverviewNativeSceneFixture();

test.each([
  'linked',
  'unlinked',
  'current legacy',
  'deleted predecessor',
] as const)(
  'an earlier conversation shows the latest typed report: %s',
  async mode => {
    const f = await healthContextFixture();
    const phase = AppState.currentState;
    const records = new AbortController();
    const stores: (() => void)[] = [];
    let unmount: (() => Promise<void>) | undefined;
    try {
      AppState.currentState = 'active';
      installProtection();
      const { newStore, Screen, database, storage, onOpenCitation } =
        await openFixture(f);
      const { send, generate } = stockSender(f);
      const original = newStore();
      stores.push(original.dispose);
      await original.attachExisting('selected', 0, now);
      const view = await render(<Screen store={original} send={send} />);
      unmount = view.unmount;
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(await screen.findByText(answer.observations)).toBeTruthy();
      await view.unmount();
      unmount = undefined;
      original.dispose();

      const row = (await listGeneratedReports(database)).find(
        item => item.origin === 'conversation' && item.kind === 'possibilities',
      );
      if (!row) throw new Error('Expected the saved Reports catalog row.');
      const exact = await readConversationReportEvidence(
        database,
        row,
        records.signal,
        {
          isCurrentDatabase: owner => owner === database,
          retireSelection: () => {},
        },
      );
      expect(exact?.possibilityOriginalCurrent?.()).toBe(true);
      expect(exact?.conversationPossibility?.sections[0]?.content).toBe(
        answer.observations,
      );
      expect(exact?.conversationSources?.target.sessionId).toBe('selected');
      records.abort();

      const rollover = new AbortController();
      expect(
        (
          await storage.continuousSession(
            { providerId: 'sample', modelId: 'sample' },
            'legacy-ignored',
            now,
            rollover.signal,
          )
        ).id,
      ).toBe('selected');
      const generation = await storage.currentGeneration();
      const currentTime = '2026-10-06T00:00:00.000Z';
      const current =
        mode === 'unlinked'
          ? (await storage.createSession('successor', generation),
            {
              id: 'successor',
              version: 0,
              updatedAt: currentTime,
            })
          : await storage.continuousSession(
              { providerId: 'sample', modelId: 'next-model' },
              'successor',
              currentTime,
              rollover.signal,
            );
      const readEdge = () =>
        storage.readConversationDisplayPredecessor(
          { id: current.id, version: current.version, generation },
          rollover.signal,
        );
      expect(await readEdge()).toEqual(
        mode === 'unlinked' ? null : { id: 'selected', version: 0, generation },
      );
      if (mode === 'current legacy') {
        const request = {
          id: 'synthetic-current-untyped',
          sessionId: current.id,
          sessionVersion: current.version,
          question: 'Synthetic current possibility question',
          createdAt: currentTime,
        };
        await storage.startRequest(request);
        await storage.append({
          ...request,
          answer: 'Synthetic unsupported current possibility',
          entryIntent: 'possibilities',
          providerId: 'sample',
          modelId: 'next-model',
          status: 'complete',
          sources: [],
        });
        expect((await storage.read(request.id))?.entryIntent).toBe(
          'possibilities',
        );
      }
      const successor = newStore();
      stores.push(successor.dispose);
      await successor.attachExisting(
        current.id,
        current.version,
        current.updatedAt,
      );
      ({ unmount } = await render(<Screen store={successor} send={send} />));
      // #3150: the latest saved report shows whichever model's conversation
      // saved it, linked or not, and in whatever format it was saved. A newer
      // untyped report (here one with no sources) wins over an older one in
      // the template, shown exactly as saved.
      expect(
        await screen.findByText(
          mode === 'current legacy'
            ? 'Synthetic unsupported current possibility'
            : answer.observations,
        ),
      ).toBeTruthy();
      if (mode === 'current legacy')
        expect(screen.queryByText(answer.observations)).toBeNull();
      expect(
        screen.queryByText('저장한 질병 가능성 보고서를 불러오지 못했어요.'),
      ).toBeNull();
      expect(
        screen.queryByTestId('generated-report-source-citation-0'),
      ).toBeNull();
      if (mode === 'deleted predecessor') {
        await act(async () => {
          await storage.removeOwnedSession('selected', 0);
        });
        expect(await readEdge()).toBeNull();
        expect(screen.queryByText(answer.observations)).toBeNull();
        expect(
          screen.queryByTestId('generated-report-source-citation-0'),
        ).toBeNull();
      }
      expect(onOpenCitation).not.toHaveBeenCalled();
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      records.abort();
      await unmount?.();
      for (const dispose of stores) dispose();
      AppState.currentState = phase;
      f.close();
    }
  },
);
