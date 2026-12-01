import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
import { createConsentGeneration } from '../agent/execution/consentGeneration';
import type { SettingsConsentIdentity } from '../agent/execution/settingsConsentGrant';

type ReviewOwner = Readonly<{
  identity: SettingsConsentIdentity;
  current: () => boolean;
}>;

const service = 'com.orot.mobile.conversation-photo-retention-review.v1';
const account = 'conversation-photo-retention-review';
const revoked = { version: 1, status: 'revoked' } as const;
const validGeneration = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const key = (identity: SettingsConsentIdentity) =>
  JSON.stringify([
    identity.providerId,
    identity.modelId,
    identity.recipient,
    identity.authorityGeneration,
    identity.credentialEpoch,
  ]);

/** This review is a device-local Settings preference. Only a future native
 * canonical enrollment may turn it into authority over photo bytes. */
export function createConversationPhotoRetentionReview(
  persistence: {
    read(): Promise<unknown>;
    write(value: object): Promise<void>;
  },
  mint = createConsentGeneration,
) {
  let tail = Promise.resolve<unknown>(undefined);
  let revision = 0;
  let blocked = false;
  const change = (write: (current: () => boolean) => Promise<boolean>) => {
    blocked = true;
    const issued = ++revision;
    const current = () => revision === issued;
    const next = tail.catch(() => undefined).then(() => write(current));
    tail = next;
    return next;
  };
  return {
    async read(owner: ReviewOwner | null) {
      const issued = revision;
      await tail;
      if (blocked || revision !== issued || !owner?.current()) return null;
      const raw = await persistence.read();
      if (blocked || revision !== issued || !owner.current()) return null;
      if (!raw || typeof raw !== 'object') return null;
      const row = raw as Record<string, unknown>;
      return row.version === 1 &&
        row.status === 'reviewed' &&
        row.selection === key(owner.identity) &&
        validGeneration(row.generation)
        ? row.generation
        : null;
    },
    approve(owner: ReviewOwner) {
      if (!owner.current()) return Promise.resolve(false);
      const selection = key(owner.identity);
      return change(async current => {
        if (!current() || !owner.current()) return false;
        const generation = mint();
        if (!validGeneration(generation)) return false;
        await persistence.write({
          version: 1,
          status: 'reviewed',
          selection,
          generation,
        });
        if (!current() || !owner.current()) {
          await persistence.write(revoked);
          return false;
        }
        blocked = false;
        return true;
      });
    },
    revoke() {
      // Invalidate a held read before the durable tombstone enters the queue.
      return change(async current => {
        await persistence.write(revoked);
        return current();
      });
    },
  };
}

export const conversationPhotoRetentionReview =
  createConversationPhotoRetentionReview({
    async read() {
      const value = await getGenericPassword({ service });
      if (value === false || value.username !== account) return null;
      try {
        return JSON.parse(value.password) as unknown;
      } catch {
        return null;
      }
    },
    async write(record) {
      const saved = await setGenericPassword(account, JSON.stringify(record), {
        service,
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      if (!saved) throw new Error('Photo retention choice could not be saved.');
    },
  });
