import type { SqlDatabase } from '@orot/storage';
import {
  notifyCommittedAgentMemoryVisibility,
  subscribeAgentMemoryVisibility,
} from './agentMemoryVisibilityEvents';
import type {
  LegacyMemorySweepStatus as LegacyStatus,
  LegacyMemorySweepResult as LegacyPage,
} from './legacyMemorySweep';
export interface LegacyRootPorts {
  readonly open: () => Promise<SqlDatabase>;
  readonly stillCurrentOwner: (owner: SqlDatabase) => boolean;
  readonly step: (
    owner: SqlDatabase,
    lease: {
      readonly signal: AbortSignal;
      readonly current: () => boolean;
      readonly confirm: () => Promise<boolean>;
      readonly after?: number | null;
    },
  ) => Promise<LegacyPage>;
  readonly publish: (owner: SqlDatabase, status: LegacyStatus) => void;
  readonly watchCommitted: (
    owner: SqlDatabase,
    current: () => boolean,
    wake: () => void,
  ) => () => void;
  readonly delayMs: number;
}
let currentProductionMemoryOwner: ((owner: SqlDatabase) => boolean) | undefined;
export const productionLegacyPorts: LegacyRootPorts = {
  async open() {
    const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
      await import('./secureDatabase');
    currentProductionMemoryOwner = isCurrentLocalAgentMemoryDatabase;
    return openLocalAgentMemoryDatabase();
  },
  stillCurrentOwner(owner) {
    return currentProductionMemoryOwner?.(owner) === true;
  },
  async step(owner, lease) {
    const { runLegacyMemorySweep } = await import('./legacyMemorySweep');
    return runLegacyMemorySweep(owner, lease);
  },
  publish(owner) {
    notifyCommittedAgentMemoryVisibility(owner);
  },
  watchCommitted: subscribeAgentMemoryVisibility,
  delayMs: 150,
};
