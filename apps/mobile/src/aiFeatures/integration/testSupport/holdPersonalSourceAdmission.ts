import type { EvidenceReference } from '@orot/agent-runtime';
import {
  personalSourceCaptures,
  type ResolveConversationToolSource,
} from '../../../ragConversation/personalToolSourceRoute';

export function holdPersonalSourceAdmission(
  resolve: ResolveConversationToolSource,
) {
  const lease = new AbortController();
  let finish!: (value: EvidenceReference | undefined) => void;
  const admit = jest.fn(
    () =>
      new Promise<EvidenceReference | undefined>(settle => {
        finish = settle;
      }),
  );
  const capture = jest.fn(() => ({
    signal: lease.signal,
    current: () => !lease.signal.aborted,
    retire: () => lease.abort(),
    admit,
  }));
  personalSourceCaptures.set(resolve, capture);
  return {
    retire: () => lease.abort(),
    finish: (value: EvidenceReference | undefined) => finish(value),
    admit,
    capture,
    signal: lease.signal,
  };
}
