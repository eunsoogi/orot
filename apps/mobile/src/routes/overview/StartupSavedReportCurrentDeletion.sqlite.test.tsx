import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/readOnlyKeychain';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import {
  withScene,
  spyValidation,
} from './testSupport/savedReportDisplayScene';
import { stockSender } from './testSupport/overviewPossibilityFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { prepareConversationSessionDeletion } from '../../storage/conversationSessionDeletion';
import { locateLatestOverviewPossibilitySession } from '../../generatedReports/readLatestOwnedPossibility';

const empty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';

test.each(['possibility', 'predecessor'] as const)(
  'cold preview follows the remaining exact saved report after final current-session deletion (%s)',
  mode =>
    withScene(async () => {
      const controller = new AbortController();
      const seeded = await seedStartupSavedReport(mode, controller.signal);
      const { database, storage } = seeded;
      const validation = spyValidation();
      const savedRows = () =>
        database.execute(
          "SELECT * FROM conversation_artifacts WHERE session_id = 'selected' ORDER BY id",
        );
      try {
        const previous = await locateLatestOverviewPossibilitySession(database);
        expect(previous).toEqual({ id: 'selected', version: 0 });
        const originals = await savedRows();
        const pointer = async () =>
          (
            await database.execute(
              'SELECT * FROM conversation_active_model WHERE singleton=1',
            )
          ).rows;
        const before = await pointer();
        expect(before).toHaveLength(1);
        const currentId = String(before[0]?.session_id);
        if (mode === 'predecessor') {
          const owner = await storage.continuousSession(
            seeded.model,
            'unused',
            '2026-10-07T00:00:00.000Z',
            controller.signal,
          );
          expect(owner.id).toBe(currentId);
          expect(owner.id).not.toBe(previous?.id);
          Object.assign(seeded.continuous, {
            id: owner.id,
            modelId: seeded.model.modelId,
            updatedAt: owner.updatedAt,
          });
          const saving = seeded.newStore();
          try {
            await saving.attachExisting(
              owner.id,
              owner.version,
              owner.updatedAt,
            );
            const { send } = stockSender(seeded.fixture);
            const view = await render(
              <seeded.Screen store={saving} send={send} />,
            );
            try {
              expect(
                await screen.findByText(answer.observations),
              ).toBeVisible();
              await fireEvent.press(
                screen.getByTestId('overview-create-possibility'),
              );
              expect(send).toHaveBeenCalledTimes(1);
              expect(
                await locateLatestOverviewPossibilitySession(database),
              ).toEqual({
                id: owner.id,
                version: owner.version,
              });
            } finally {
              await view.unmount();
            }
          } finally {
            saving.dispose();
          }
        }
        const prepared = await prepareConversationSessionDeletion(
          database,
          async () => {},
          currentId,
        );
        if (prepared.status !== 'ready')
          throw new Error('Missing deletion preview.');
        await act(async () => {
          expect(await prepared.commit()).toBe('deleted');
        });
        expect(await storage.activeSessionVersion(currentId)).toBeNull();
        expect(await pointer()).toEqual(before);
        expect(await locateLatestOverviewPossibilitySession(database)).toEqual(
          mode === 'predecessor' ? previous : null,
        );
        validation.reset();
        const preview = await mountStartupPreview(database);
        try {
          if (mode === 'predecessor') {
            expect(screen.getByText(answer.observations)).toBeVisible();
            expect(screen.queryByText(empty)).toBeNull();
            expect(await savedRows()).toEqual(originals);
          } else {
            expect(screen.getByText(empty)).toBeVisible();
            expect(screen.queryByText(answer.observations)).toBeNull();
          }
          expect(await pointer()).toEqual(before);
          expect(await storage.activeSessionVersion(currentId)).toBeNull();
          expect(validation.calls()).toEqual([0, 0, 0]);
          const display = await readStartupOverviewReports({
            database,
            isCurrentDatabase: candidate => candidate === database,
            signal: controller.signal,
            selected: new Set(['possibility']),
          });
          try {
            expect(display.handoff).toBeUndefined();
            if (mode === 'predecessor') {
              expect(display.possibility.status).toBe('ready');
              if (display.possibility.status === 'ready')
                expect(display.possibility.result).not.toHaveProperty(
                  'conversationSources',
                );
            } else expect(display.possibility.status).toBe('verified-empty');
          } finally {
            display.retire();
          }
        } finally {
          await preview.unmount();
        }
      } finally {
        validation.restore();
        controller.abort();
        seeded.close();
      }
    }),
);
