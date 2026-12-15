import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';

const fs = require('node:fs') as { existsSync(filename: string): boolean };

// A file-backed FIFO must finish its pending work before its directory goes
// away. A plain in-memory close cannot detect a missing await on that path.
test.each(['return', 'reject'])('drains the queue before %s', async outcome => {
  const queue = openOpSqliteFileQueue();
  const error = new Error('synthetic rejection');
  const close = jest.spyOn(queue, 'close');
  const result = withMigratedConnection(queue, async fixture => {
    expect(fixture).toBe(queue);
    expect(fs.existsSync(fixture.filename)).toBe(true);
    const rows = await fixture.database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    if (outcome === 'reject') throw error;
    return 'finished';
  });
  if (outcome === 'reject') await expect(result).rejects.toBe(error);
  else await expect(result).resolves.toBe('finished');
  expect(close).toHaveBeenCalledTimes(1);
  expect(fs.existsSync(queue.filename)).toBe(false);
});
