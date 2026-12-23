import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import { act, screen } from '@testing-library/react-native';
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
