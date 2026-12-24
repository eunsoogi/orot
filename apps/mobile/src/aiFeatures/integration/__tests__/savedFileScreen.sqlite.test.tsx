import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  notifyLocalSourceDeleted,
  type SourceDeletionDetails,
} from '../../../storage/localDataClearEvents';
import { fileClaim } from '../testSupport/savedFileConversationFixture';
import {
  mountFileConversation,
  unavailableText,
  type MountedFileConversation,
} from '../testSupport/savedFileScreenFixture';
import { fileTurnText } from '../testSupport/selectedFileTurnFixture';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';

jest.mock('../../../ragConversation/ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

afterEach(() => jest.restoreAllMocks());

const deleted = (details?: SourceDeletionDetails) =>
  act(async () => notifyLocalSourceDeleted('local', undefined, details));

/** Everything that reads the conversation again while the person stays in it. */
const events: Record<string, (app: MountedFileConversation) => Promise<void>> =
  {
    'a saved visit question is removed': () =>
      deleted({
        scopedDerivedDeletion: {
          visitQuestionIds: new Set(['saved-question']),
          invalidatedArtifactIds: new Set(),
        },
        artifactIds: new Set(),
        summaryIds: new Set(),
      }),
    'a saved report of another turn is deleted': () =>
      deleted({
        catalogRemoval: true,
        removedCatalogArtifactId: 'another-turn',
        artifactIds: new Set(['another-turn']),
        summaryIds: new Set(),
      }),
    'a memory or another local record is deleted': () => deleted(),
    'deleting this conversation fails': async app => {
      jest
        .spyOn(app.options.retention!, 'hide')
        .mockRejectedValueOnce(new Error('Synthetic deletion failure.'));
      await act(async () => app.store.remove(app.session().id));
      expect(app.session().deletionError).not.toBe('');
    },
    'this conversation is deleted and Undo is used': async app => {
      await act(async () => app.store.remove(app.session().id));
      expect(app.store.getSnapshot().deleted).not.toBeNull();
      expect(screen.queryByText(new RegExp(fileClaim))).toBeNull();
      await act(async () => app.store.undoRemove());
    },
  };

test.each(
  Object.keys(events).flatMap(event =>
    fileTurnModels.map(model => [event, model] as const),
  ),
)('the file source still opens on its text after %s: %s', (event, model) =>
  withMigratedDatabase(async ({ database }) => {
    const app = await mountFileConversation(model, database);
    try {
      await expect(app.openSource()).resolves.toEqual([fileTurnText]);
      const { id } = app.session();
      await events[event]!(app);
      await app.settle();
      expect(app.session().id).toBe(id);
      await expect(app.openSource()).resolves.toEqual([fileTurnText]);
    } finally {
      await app.close();
    }
  }),
);

test.each(
  (['one failed write', 'writes that fail until the retry'] as const).flatMap(
    failure => fileTurnModels.map(model => [failure, model] as const),
  ),
)(
  'an unsaved answer keeps its file source when deleting the conversation fails too and the answer is then saved: %s, %s',
  (failure, model) =>
    withMigratedDatabase(async ({ database }) => {
      const writes: jest.SpyInstance[] = [];
      const fail = (spy: jest.SpyInstance) => {
        const refuse = async () => {
          throw new Error('Synthetic storage failure.');
        };
        if (failure === 'one failed write') spy.mockImplementationOnce(refuse);
        else spy.mockImplementation(refuse);
        writes.push(spy);
      };
      const app = await mountFileConversation(
        model,
        database,
        ({ storage, options }) => {
          fail(jest.spyOn(storage, 'append'));
          fail(jest.spyOn(options.retention!, 'hide'));
        },
      );
      try {
        const retryTitle = '답변 저장 다시 시도';
        expect(screen.getByText(retryTitle)).toBeTruthy();
        await expect(app.openSource()).resolves.toEqual([fileTurnText]);
        const { id } = app.session();
        await act(async () => app.store.remove(id));
        await app.settle();
        expect(app.session().deletionError).not.toBe('');
        expect(screen.queryByText(new RegExp(fileClaim))).toBeNull();
        writes.forEach(spy => spy.mockRestore());

        await fireEvent.press(screen.getByText(retryTitle));
        await app.settle();
        expect(app.session()).toMatchObject({ id, unsavedCount: 0 });
        expect(screen.queryByText(retryTitle)).toBeNull();
        expect(screen.getByText(new RegExp(fileClaim))).toBeTruthy();
        await expect(app.openSource()).resolves.toEqual([fileTurnText]);
      } finally {
        await app.close();
      }
    }),
);

test('a conversation that is left and loaded again shows no file text', () =>
  withMigratedDatabase(async ({ database }) => {
    const app = await mountFileConversation('on-device', database);
    try {
      const { id } = app.session();
      await app.storage.createSession(
        'another-conversation',
        await app.storage.currentGeneration(),
      );
      await act(async () => {
        const other = await app.store.attachExisting(
          'another-conversation',
          0,
          '2035-01-01T00:00:00.000Z',
          false,
        );
        app.store.select(other!);
      });
      await app.settle();
      await deleted();
      await app.settle();
      await act(async () => app.store.select(id));
      await app.settle();
      await expect(app.openSource()).resolves.toEqual([unavailableText]);
    } finally {
      await app.close();
    }
  }));
