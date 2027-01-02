import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { setupMemoryEnrollments } from '../ordinaryConversationMemoryEnrollment';

/** The report-link switch over a synthetic database and Keychain. A test file that
 * uses it mocks both native owners first. */
type Owners = typeof import('../ordinaryConversationMemoryDeviceOwner');
type Owner = Owners['visitQuestionsLinkMemoryDeviceOwner'];
type Row = { enabled: number; generation: number; device_epoch: string | null };
type Status = 'active' | 'suspended' | 'revoked';
const live = () => true;
export const epoch = 'a'.repeat(64);
export const otherEpoch = 'b'.repeat(64);
export const on: Row = { enabled: 1, generation: 1, device_epoch: epoch };
export const off: Row = { enabled: 0, generation: 2, device_epoch: null };

const table = 'visit_questions_link_memory';
const identity = 'visit-questions-link-memory';

export let keychain: Map<string, { username: string; password: string }>;
let databases: ReturnType<typeof openSqliteTestDatabase>[];
beforeEach(() => {
  keychain = new Map();
  databases = [];
});
afterEach(() => databases.forEach(database => database.close()));

/** A started app: only the database and the Keychain outlive a restart. */
export function start(database: unknown): Owner {
  let owner!: Owner;
  jest.isolateModules(() => {
    const native = require('react-native-keychain') as jest.Mocked<
      typeof import('react-native-keychain')
    >;
    native.getGenericPassword.mockImplementation(
      async options => (keychain.get(options!.service!) ?? false) as never,
    );
    native.setGenericPassword.mockImplementation(
      async (username, password, options) => {
        keychain.set(options!.service!, { username, password });
        return {} as never;
      },
    );
    require('../secureDatabase').openLocalAgentMemoryDatabase.mockResolvedValue(
      database,
    );
    const owners =
      require('../ordinaryConversationMemoryDeviceOwner') as Owners;
    owner = owners.visitQuestionsLinkMemoryDeviceOwner;
  });
  return owner;
}

export async function state(
  row?: Row,
  key?: { status: Status; generation?: string },
) {
  const sqlite = openSqliteTestDatabase(':memory:');
  databases.push(sqlite);
  await setupMemoryEnrollments(sqlite.database);
  if (row)
    await sqlite.database.execute(
      `INSERT INTO ${table}_enrollment VALUES (1, ?, ?, ?)`,
      [row.enabled, row.generation, row.device_epoch],
    );
  if (key)
    keychain.set(`com.orot.mobile.${identity}-authority.v1`, {
      username: `${identity}-authority`,
      password: JSON.stringify({ version: 1, generation: epoch, ...key }),
    });
  const app = { owner: start(sqlite.database) };
  return {
    database: sqlite.database,
    restart: () => {
      app.owner = start(sqlite.database);
    },
    settings: async () =>
      app.owner.readSettings((await app.owner.openOwner()) as never),
    saves: async () => Boolean(await app.owner.captureAdmission()),
    turnOff: async () => (await app.owner.openOwner()).revoke(),
    turnOn: async () => (await app.owner.openOwner()).enable(live),
    row: async () =>
      (
        await sqlite.database.execute(
          `SELECT enabled, generation, device_epoch FROM ${table}_enrollment`,
        )
      ).rows[0] as Row | undefined,
    key: () => {
      const value = keychain.get(`com.orot.mobile.${identity}-authority.v1`);
      return value && (JSON.parse(value.password).status as Status);
    },
  };
}
