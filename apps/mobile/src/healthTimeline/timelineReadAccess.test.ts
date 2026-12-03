import type { SqlDatabase } from '@orot/storage';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { attachProtectedReadEpoch } from '../storage/protectedReadLease';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../storage/secureDatabase';
import {
  readProtectedTimeline,
  TimelineReadRestricted,
} from './timelineReadAccess';

jest.mock('../storage/nativeProtectedData');
jest.mock('../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const owner: SqlDatabase = {
  execute: jest.fn(),
  transaction: jest.fn(),
};
let loseAccess: () => void;
const unsubscribe = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss(listener) {
      loseAccess = listener;
      return unsubscribe;
    },
  });
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  attachProtectedReadEpoch(owner, {
    ownerIdentity: {},
    active: 0,
    mutation: 0,
    workoutMutation: 0,
    pendingWorkoutMetadata: 0,
    pending: 0,
    dirtyTransactions: 0,
  });
});

test('protection lost while opening storage prevents any read from dispatching', async () => {
  jest.mocked(openLocalAgentMemoryDatabase).mockImplementationOnce(async () => {
    loseAccess();
    return owner;
  });
  const read = jest.fn();
  await expect(readProtectedTimeline(read)).rejects.toBeInstanceOf(
    TimelineReadRestricted,
  );
  expect(read).not.toHaveBeenCalled();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

test('a retired owner cannot publish results even after the read finishes', async () => {
  await expect(
    readProtectedTimeline(async sql => {
      expect(sql).toBe(owner);
      jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(false);
      return ['synthetic'];
    }),
  ).rejects.toThrow('The local read was superseded.');
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
