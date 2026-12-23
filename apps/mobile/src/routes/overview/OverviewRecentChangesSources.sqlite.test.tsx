import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  screen,
  within,
  waitFor,
} from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { ConversationSourcePill } from '../../ragConversation/ConversationSourcePill';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import {
  recentSourceLayouts,
  seedRecentComparisonSources,
} from './testSupport/recentComparisonSourceFixture';
import {
  bindOverviewComparisonOwner,
  readOverviewComparisonSource,
} from './overviewComparisonSource';
import type { OverviewComparisonSourceReader } from './overviewComparisonSource';
import { projectOverviewMetricSnapshot } from './metricLoader';
import {
  mountRecentChanges,
  registerRecentChangesScene,
} from './testSupport/recentChangesFixture';

registerRecentChangesScene();

test.each(recentSourceLayouts)(
  'a ready actual SQLite comparison offers an original source action in $label',
  async ({ label, geometry }) => {
    await withMigratedDatabase(
      async ({ database }) => {
        await ensureHealthContextGeneration(database);
        const repository = createRecordRepository(database);
        const { now, originals } =
          await seedRecentComparisonSources(repository);
        expect(originals).toHaveLength(14);
        let currentOwner = true;
        bindOverviewComparisonOwner(database, () => currentOwner);
        const { metrics } = await projectOverviewMetricSnapshot(
          database,
          now,
          ['bodyMass', 'heartRate'],
          undefined,
          'overview-display',
        );
        expect(metrics.bodyMass?.comparison).toMatchObject({
          previous: 60,
          recent: 63,
          previousCoverage: 7,
          recentCoverage: 7,
        });
        const originalWindow = Dimensions.get('window');
        const readSource: jest.MockedFunction<OverviewComparisonSourceReader> =
          jest.fn((source, signal, current) =>
            readOverviewComparisonSource(database, source, signal, current),
          );
        const host = await mountRecentChanges(
          metrics,
          ['bodyMass', 'heartRate'],
          true,
          readSource,
        );
        try {
          await host.open();
          const route = host.controller.getSnapshot().currentRoute;
          expect(route.name).toEqual('overview-recent-changes');
          const published = host.owner.get(route);
          expect(published?.kind).toBe('ready');
          await act(async () =>
            Dimensions.set({
              window: {
                ...originalWindow,
                width: geometry.windowBounds.width,
                height: geometry.windowBounds.height,
              },
            }),
          );
          await fireEvent(
            screen.getByTestId('navigation-window-geometry-sensor'),
            'geometryChange',
            { nativeEvent: geometry },
          );
          await fireEvent(
            screen.getByTestId('navigation-visible-viewport'),
            'layout',
            { nativeEvent: { layout: geometry.windowBounds } },
          );
          const detail = within(
            screen.getByTestId('overview-recent-changes-detail'),
          );
          const card = detail.getByTestId(
            'overview-recent-change-card-bodyMass',
          );
          expect(card).toBeVisible();
          expect(card).toHaveTextContent(/3 kg 늘었어요/u);
          expect(screen.getByTestId('navigation-back')).toBeEnabled();
          expect(readSource).not.toHaveBeenCalled();
          const actions = [
            ...detail.queryAllByRole('button', { includeHiddenElements: true }),
            ...detail.queryAllByRole('link', { includeHiddenElements: true }),
          ];
          // The issue requires original-source navigation for the displayed finding, not just colored amounts.
          expect(actions.length).toBe(2);
          // Both live card callbacks run within the same UI turn before a
          // modal commit can remove the origin's accessibility actions.
          const sourcePress = (metric: string) => {
            let fiber = detail.getByTestId(
              'overview-recent-change-source-' + metric,
            ).unstable_fiber;
            while (fiber && fiber.type !== ConversationSourcePill)
              fiber = fiber.return;
            const press: unknown = fiber?.memoizedProps?.onPress;
            if (typeof press !== 'function')
              throw Error('Missing original mounted source press handler');
            return press as () => void;
          };
          const bodyPress = sourcePress('bodyMass');
          const heartPress = sourcePress('heartRate');
          await act(async () => {
            bodyPress();
            heartPress();
          });
          expect(
            screen.getAllByTestId('conversation-personal-source-sheet'),
          ).toHaveLength(1);
          await waitFor(() =>
            expect(
              screen.getByTestId('ai-feature-source-section-13'),
            ).toBeVisible(),
          );
          expect(readSource).toHaveBeenCalledTimes(1);
          const sourceResult: Awaited<
            ReturnType<OverviewComparisonSourceReader>
          > = await readSource.mock.results[0]!.value;
          expect(sourceResult.status).toBe('available');
          if (
            sourceResult.status !== 'available' ||
            sourceResult.document.sourceKind !== 'personal_record'
          )
            throw new Error('Source unavailable');
          expect(
            sourceResult.document.records.map(row => row.record.id).sort(),
          ).toEqual(originals.map(row => row.id).sort());
          expect(sourceResult.document.records.map(row => row.record)).toEqual(
            expect.arrayContaining(originals),
          );
          const oldClose = screen.getByTestId(
            'conversation-personal-source-sheet',
          ).props.onRequestClose as () => void;
          const originalCurrent = readSource.mock.calls[0]![2];
          await fireEvent(
            screen.getByTestId('conversation-personal-source-sheet'),
            'requestClose',
          );
          expect(originalCurrent()).toBe(false);
          expect(screen.queryByTestId('ai-feature-source-detail')).toBeNull();
          expect(host.owner.get(route)).toBe(published);
          expect(readSource).toHaveBeenCalledTimes(1);
          if (label === 'compact') {
            // An unrelated actual record mutation cannot retire the existing source.
            const unrelated = {
              ...originals[0]!,
              id: 'unrelated-original',
              effectiveAt: now.toISOString(),
              endedAt: now.toISOString(),
            };
            await repository.put('health_observation', unrelated);
            await fireEvent.press(
              detail.getByTestId('overview-recent-change-source-bodyMass'),
            );
            await waitFor(() =>
              expect(
                screen.getByTestId('ai-feature-source-section-13'),
              ).toBeVisible(),
            );
            expect(readSource).toHaveBeenCalledTimes(2);
            // The prior native close and pending read cannot affect this same-source reopen.
            await act(async () => oldClose());
            expect(
              screen.getByTestId('ai-feature-source-section-13'),
            ).toBeVisible();
            expect(originalCurrent()).toBe(false);
            expect(readSource.mock.calls[1]![2]()).toBe(true);
            await fireEvent(
              screen.getByTestId('conversation-personal-source-sheet'),
              'requestClose',
            );
            // Mutating a contributor without changing its ID must not present it as the original.
            await repository.put('health_observation', {
              ...originals[0]!,
              value: { kind: 'quantity', amount: 65, unit: 'kg' },
            });
            await fireEvent.press(
              detail.getByTestId('overview-recent-change-source-bodyMass'),
            );
            await waitFor(() =>
              expect(
                screen.getByTestId('ai-feature-source-changed'),
              ).toBeVisible(),
            );
            expect(
              screen.queryByTestId('ai-feature-source-section-0'),
            ).toBeNull();
            expect(readSource).toHaveBeenCalledTimes(3);
            await fireEvent(
              screen.getByTestId('conversation-personal-source-sheet'),
              'requestClose',
            );
            currentOwner = false;
            await fireEvent.press(
              detail.getByTestId('overview-recent-change-source-bodyMass'),
            );
            expect(readSource).toHaveBeenCalledTimes(3);
            expect(
              screen.queryByTestId('conversation-personal-source-sheet'),
            ).toBeNull();
          }
        } finally {
          await host.view.unmount();
          await act(async () => Dimensions.set({ window: originalWindow }));
        }
      },
      { file: true },
    );
  },
);
