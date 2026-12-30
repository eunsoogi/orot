import { runMigrations } from '@orot/storage';
import { useState, type ReactNode } from 'react';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository, type DietRepository } from '../dietRepository';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import type { DietRouteActions } from '../dietRouteActions';
import {
  createDietSession,
  DietRepositoryContext,
  DietSessionContext,
  type DietSession,
} from '../dietSession';
import {
  DietMenuAnalysisContext,
  type DietMenuAnalysisPorts,
} from '../dietMenuAnalysisPorts';
import { fakeDietMenuAnalysis } from './dietMenuAnalysisSupport';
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
    // Navigation accepts by default; a test that needs a refusal returns null.
    push: jest.fn((name: AppNavigationRoute) => ({ name, key: name })),
    replace: jest.fn(() => null),
    onBack: jest.fn(async () => true),
    onHome: jest.fn(async () => true),
  };
  return {
    ...fake,
    repository,
    session,
    actions,
    database: connection.database,
    close: connection.close,
  };
}

export function DietProviders({
  repository,
  session,
  analysis,
  children,
}: {
  readonly repository: DietRepository;
  readonly session: DietSession;
  /** Menu analysis; automatic analysis is off unless a test passes its own fake. */
  readonly analysis?: DietMenuAnalysisPorts;
  readonly children: ReactNode;
}) {
  const [ports] = useState(() => analysis ?? fakeDietMenuAnalysis());
  return (
    <DietRepositoryContext.Provider value={() => repository}>
      <DietSessionContext.Provider value={session}>
        <DietMenuAnalysisContext.Provider value={() => analysis ?? ports}>
          {children}
        </DietMenuAnalysisContext.Provider>
      </DietSessionContext.Provider>
    </DietRepositoryContext.Provider>
  );
}
