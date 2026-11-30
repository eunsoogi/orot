import type { SqlDatabase } from '@orot/storage';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';

/** Replay the production owner/facade and serialize native-shaped fixture transactions. */
export function freshGuardedArchiveFixture(raw: SqlDatabase) {
  let tail = Promise.resolve();
  let setupCount = 0;
  const database = agentMemoryDatabaseFacade(
    guardedNativeDatabase({
      execute: raw.execute,
      transaction(operation) {
        const result = tail.then(() =>
          raw.transaction(tx =>
            operation({
              ...tx,
              execute(sql, args) {
                if (
                  sql.startsWith(
                    'CREATE TABLE IF NOT EXISTS conversation_artifact_generation',
                  )
                )
                  setupCount++;
                return tx.execute(sql, args);
              },
            }),
          ),
        );
        tail = result.catch(() => {});
        return result;
      },
    }),
  );
  return { database, setupCount: () => setupCount };
}

const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...paths: string[]): string };

export function createArchiveFixturePath() {
  const temp = mkdtempSync(join(tmpdir(), 'orot-archive-'));
  return {
    path: join(temp, 'fixture.sqlite'),
    cleanup: () => rmSync(temp, { recursive: true, force: true }),
  };
}
