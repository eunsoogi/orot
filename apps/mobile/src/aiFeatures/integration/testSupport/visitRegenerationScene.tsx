import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import type { VisitModelKind } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import { guardedVisitHealth, launchVisitCard } from './visitCardLaunch';
import { scriptedModel, selectedModel } from './visitRegenerationModel';
import { seedVisitRegenerationRecords } from './visitRegenerationRecords';

/** The real At a Glance card, workflow, tools and save over one SQLite file.
 * Only the model replies, the meal grant and the photo description are
 * synthetic. `reopen` closes the file and starts the app again. */
export async function openVisitRegenerationScene(
  kind: VisitModelKind,
  file: string,
) {
  const seeded = await visitHealthFixture('sleep', file);
  let health = guardedVisitHealth(seeded);
  let close = () => seeded.close();
  let storage = createConversationArtifactStorage(health.database);
  await seedVisitRegenerationRecords(health.database, storage);
  jest
    .spyOn(defaultVisitQuestionRouteOperations, 'save')
    .mockImplementation(input =>
      saveVisitQuestionRoute(input, async () =>
        jest.requireActual('../../../agent/visitQuestions/localContext'),
      ),
    );
  installExecutionPhases();
  let ids = 0;
  const createId = () => `visit-${++ids}`;
  const model = scriptedModel();
  let beforeAnswer: (() => Promise<unknown>) | undefined;
  const selected = selectedModel(kind, model, () => beforeAnswer?.());
  let app = await launchVisitCard(health, storage, selected, createId);
  const leave = async () => {
    await app.leave();
    close();
  };
  return {
    get database() {
      return health.database;
    },
    get storage() {
      return storage;
    },
    records: () => health.records,
    saved: () => health.records.list('visit_question'),
    /** Presses the button once. `during` runs before the final model call. */
    async generate(tag: string, during?: () => Promise<unknown>) {
      model.start(tag);
      let pending = during;
      beforeAnswer =
        during &&
        (async () => {
          if (model.earlierRead() < 1) return;
          const change = pending;
          pending = undefined;
          await change?.();
        });
      const outcome = await app.press();
      return { outcome, earlierRead: model.earlierRead() };
    },
    async save(texts: readonly string[]) {
      for (const text of texts) {
        const index = [...Array(12).keys()].find(
          i =>
            screen.queryByTestId(`next-visit-question-preview-${i}`)?.props
              .children === text,
        );
        await fireEvent.press(
          screen.getByTestId(`inline-visit-select-${index}`),
        );
      }
      await waitFor(() =>
        expect(screen.getByTestId('inline-visit-save')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('inline-visit-save'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(3000);
      });
    },
    async reopen() {
      await leave();
      const again = openSqliteTestDatabase(file);
      close = () => again.close();
      health = guardedVisitHealth(seeded, again.database);
      storage = createConversationArtifactStorage(health.database);
      app = await launchVisitCard(health, storage, selected, createId);
    },
    close: leave,
  };
}
