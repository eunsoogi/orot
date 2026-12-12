import { runMigrations } from '@orot/storage';
import type { ReactNode } from 'react';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository, type DietRepository } from '../dietRepository';
import type { DietRouteActions } from '../dietRouteActions';
import {
  createDietSession,
  DietRepositoryContext,
  DietSessionContext,
  type DietSession,
} from '../dietSession';
import { fakeNative } from './dietTestSupport';

/** A migrated in-memory database, a fake photo store and a fresh session per test. */
export async function dietScreenFixture(today = '2026-12-07') {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const fake = fakeNative();
  const repository = createDietRepository(
    async () => connection.database,
    fake.native,
  );
  const session = createDietSession(today);
  const actions: DietRouteActions & {
    push: jest.Mock;
    replace: jest.Mock;
    onBack: jest.Mock;
    onHome: jest.Mock;
  } = {
    push: jest.fn(() => null),
    replace: jest.fn(() => null),
    onBack: jest.fn(async () => true),
    onHome: jest.fn(async () => true),
  };
  return { ...fake, repository, session, actions, close: connection.close };
}

export function DietProviders({
  repository,
  session,
  children,
}: {
  readonly repository: DietRepository;
  readonly session: DietSession;
  readonly children: ReactNode;
}) {
  return (
    <DietRepositoryContext.Provider value={() => repository}>
      <DietSessionContext.Provider value={session}>
        {children}
      </DietSessionContext.Provider>
    </DietRepositoryContext.Provider>
  );
}
