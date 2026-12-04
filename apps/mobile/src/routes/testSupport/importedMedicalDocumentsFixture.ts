import type {
  NavigationRouteActions,
  NavigationRouteOwnership,
} from '../../navigation/navigationRouteContracts';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createRecordRepository } from '@orot/storage';
import type { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { createMedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import type { StagedMedicalDocument } from '../../medicalDocuments/medicalDocumentNativeBridge';

export const name = 'Synthetic same name';
export const fileId = '11111111-1111-4111-8111-111111111111';
export const photoId = '22222222-2222-4222-8222-222222222222';

// Seed both inputs via the real normalized local import transaction.
export async function seedImportedMedicalDocuments(
  database: ReturnType<typeof openOpSqliteFileQueue>['database'],
) {
  const repository = createRecordRepository(database);
  let timestamp = '2035-01-01T00:00:00Z';
  const staged = (
    id: string,
    suffix: string,
    text: string,
  ): StagedMedicalDocument => ({
    id,
    displayName: name,
    contentHash: `sha256:${suffix.repeat(64)}`,
    sections: [
      { id: id + '-excerpt', text, startOffset: 0, endOffset: text.length },
    ],
  });
  const file = staged(fileId, 'a', 'Synthetic file excerpt');
  const photo = staged(photoId, 'b', 'Synthetic photo excerpt');
  const pick = jest.fn(async (source?: 'files' | 'photos') =>
    source === 'files' ? file : photo,
  );
  const service = createMedicalDocumentImportService({
    loadRepository: async () => repository,
    retainedConversationSourceIds: async () => [],
    fileDeletion: {
      reconcile: jest.fn(),
      stage: jest.fn(),
      restore: jest.fn(),
      commit: jest.fn(),
      ensureOriginal: jest.fn(),
      discard: jest.fn(),
    },
    pick,
    now: () => timestamp,
  });
  for (const kind of ['files', 'photos'] as const) {
    const selected = await service.selectDocument(kind);
    if (!selected) throw Error('Synthetic import missing.');
    expect(await service.saveDocument(selected)).toBe('saved');
    timestamp = '2035-01-02T00:00:00Z';
  }
  return { service, pick, repository };
}

export function protection(
  available: () => boolean | null | Promise<boolean | null>,
) {
  type Listener = Parameters<
    NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
  >[0];
  const listeners = new Set<Listener>();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: async () => available(),
    currentPhase: () =>
      AppState.currentState === 'inactive'
        ? 'inactive'
        : AppState.currentState === 'background'
          ? 'background'
          : 'active',
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  return (...args: Parameters<Listener>) => {
    for (const listener of listeners) listener(...args);
  };
}

/** Hold only the logical Catalog grant; the mounted navigator still performs
 * the real stack pop/focus independently and publishes its normal state. */
export function holdMedicalCatalogOwnership() {
  let held = false;
  const callbacks = new Set<() => void>();
  const owned = new WeakMap<
    NavigationRouteOwnership,
    NavigationRouteOwnership
  >();
  return {
    bind(actions: NavigationRouteActions<AppNavigationRoute>) {
      const stock = actions.ownership;
      if (!stock || actions.route.name !== 'medical-documents') return actions;
      let owner = owned.get(stock);
      if (!owner) {
        owner = {
          isCurrent: () => !held && stock.isCurrent(),
          isRetained: stock.isRetained,
          subscribe(listener) {
            callbacks.add(listener);
            const unsubscribe = stock.subscribe(listener);
            return () => {
              callbacks.delete(listener);
              unsubscribe();
            };
          },
        };
        owned.set(stock, owner);
      }
      return { ...actions, ownership: owner };
    },
    hold() {
      held = true;
      for (const callback of [...callbacks]) callback();
    },
    release() {
      held = false;
      for (const callback of [...callbacks]) callback();
    },
  };
}
