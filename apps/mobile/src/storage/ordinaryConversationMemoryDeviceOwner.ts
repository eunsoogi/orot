import type { SqlDatabase } from '@orot/storage';
import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
import { createConsentAuthority } from '../agent/execution/consentAuthority';
import { createConsentGeneration } from '../agent/execution/consentGeneration';
import { createOrdinaryConversationMemoryOwner } from './ordinaryConversationMemoryAuthority';
import { openLocalAgentMemoryDatabase } from './secureDatabase';

import type { DeviceMemoryEnrollmentScope } from './ordinaryConversationMemoryEnrollment';

type Owner = ReturnType<
  typeof createOrdinaryConversationMemoryOwner<DeviceMemoryEnrollmentScope>
>;
type SettingsStatus = 'on' | 'off' | 'unavailable';

/** Each disclosed local policy has an independent device witness and revision.
 * `startsOn` lets a switch count as on while the person never set it: neither the
 * database nor this device holds a decision. Every other state stays as it is. */
function createDeviceMemoryOwner<S extends DeviceMemoryEnrollmentScope>(
  scope: S,
  service: string,
  account: string,
  startsOn = false,
) {
  async function readDeviceAuthority(): Promise<unknown> {
    const value = await getGenericPassword({ service });
    if (value === false) return null;
    if (value.username !== account) return { invalid: true };
    try {
      const parsed: unknown = JSON.parse(value.password);
      // Only native item-not-found is absence; a stored JSON null is malformed.
      return parsed ?? { invalid: true };
    } catch {
      return { invalid: true };
    }
  }

  const authority = createConsentAuthority(
    {
      read: readDeviceAuthority,
      async write(value) {
        // This is a permission generation only, never a credential or note.
        const saved = await setGenericPassword(account, JSON.stringify(value), {
          service,
          accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
        if (saved === false)
          throw new Error('Local memory permission could not be saved.');
      },
    },
    createConsentGeneration,
  );
  const owners = new WeakMap<
    SqlDatabase,
    ReturnType<typeof createOrdinaryConversationMemoryOwner<S>>
  >();

  /** Reuse the existing protected connection without caching permission decisions.
   * All connections share the same device authority, so revocation fences them all. */
  async function openOwner() {
    const database = await openLocalAgentMemoryDatabase();
    const previous = owners.get(database);
    if (previous) return previous;
    const owner = createOrdinaryConversationMemoryOwner(
      database,
      authority,
      scope,
    );
    owners.set(database, owner);
    return owner;
  }

  let mutationRevision = 0;
  authority.subscribe(() => {
    mutationRevision++;
  });

  let firstUse: { from: number; to: number; done: Promise<void> } | undefined;
  /** Write the permission of a never-set switch and return the revision that
   * an admission from `started` continues at. Uses that start together share one
   * write. It checks both stores again, so a person turning the switch off at
   * that moment stays off, and that action also moves the revision on. */
  async function settleFirstUse(
    owner: ReturnType<typeof createOrdinaryConversationMemoryOwner<S>>,
    started: number,
  ) {
    const unset =
      started === mutationRevision &&
      (await owner.settingsEnrollmentIsUnset()) &&
      (await readDeviceAuthority()) === null;
    if (unset && started === mutationRevision) {
      const written = owner.startUnset(() => firstUse?.to === mutationRevision);
      firstUse = {
        from: started,
        to: mutationRevision,
        // A failed write leaves the switch without a permission, not on.
        done: written.then(
          () => undefined,
          () => undefined,
        ),
      };
    }
    if (firstUse?.from !== started) return started;
    await firstUse.done;
    return firstUse.to;
  }

  /** Call at fresh live composer admission, before waiting for the DB owner.
   * A grant created while that lookup is pending cannot authorize the older send. */
  async function captureAdmission() {
    let started = mutationRevision;
    const owner = await openOwner();
    let captured =
      started === mutationRevision ? await owner.capture() : undefined;
    if (!captured && startsOn) {
      started = await settleFirstUse(owner, started);
      if (started === mutationRevision) captured = await owner.capture();
    }
    if (started !== mutationRevision) return;
    const isCurrent = () =>
      started === mutationRevision && captured?.isCurrent() === true;
    return captured && isCurrent()
      ? {
          ...captured,
          isCurrent,
          confirmDevice: async () =>
            isCurrent() && (await captured.confirmDevice()) && isCurrent(),
        }
      : undefined;
  }

  /** Settings must not present an unreadable/mismatched owner as confirmed OFF.
   * The only positive ON evidence is the same capture witness used by the writer. */
  async function readSettings(owner: Owner): Promise<SettingsStatus> {
    const started = mutationRevision;
    const current = await owner.captureForSettings();
    if (started !== mutationRevision) return 'unavailable';
    if (current?.isCurrent()) return 'on';
    const off = await owner.settingsEnrollmentIsOff();
    const value = await readDeviceAuthority();
    if (!off || started !== mutationRevision) return 'unavailable';
    if (value === null) {
      const unset = startsOn && (await owner.settingsEnrollmentIsUnset());
      if (started !== mutationRevision) return 'unavailable';
      return unset ? 'on' : 'off';
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return 'unavailable';
    const row = value as Record<string, unknown>;
    return Object.keys(row).sort().join(',') === 'generation,status,version' &&
      row.version === 1 &&
      typeof row.generation === 'string' &&
      /^[a-f0-9]{64}$/.test(row.generation) &&
      (row.status === 'revoked' || row.status === 'suspended')
      ? 'off'
      : 'unavailable';
  }

  // Each settings row observes only mutations of its own device authority.
  return {
    openOwner,
    captureAdmission,
    readSettings,
    subscribe: authority.subscribe,
  };
}

// Keep the previously disclosed preference grant and its existing Keychain
// identity unchanged. It cannot stand in for the separate routine grant.
const preferences = createDeviceMemoryOwner(
  'reply-preferences',
  'com.orot.mobile.ordinary-conversation-memory-authority.v1',
  'ordinary-conversation-memory-authority',
);
export const subscribeOrdinaryMemorySettings = preferences.subscribe;
export const openOrdinaryConversationMemoryOwner = preferences.openOwner;
export const captureOrdinaryConversationMemoryAdmission =
  preferences.captureAdmission;
export const readOrdinaryConversationMemorySettings = preferences.readSettings;

// Starts on: it accepts a closed list of activities, so no health statement can
// pass it. A switch without such a list must not start on.
export const authoredRoutineMemoryDeviceOwner = createDeviceMemoryOwner(
  'authored-routine',
  'com.orot.mobile.authored-routine-memory-authority.v1',
  'authored-routine-memory-authority',
  true,
);

// General authored notes require a distinct disclosure and never inherit a narrower grant.
export const authoredNoteMemoryDeviceOwner = createDeviceMemoryOwner(
  'authored-note',
  'com.orot.mobile.authored-note-memory-authority.v1',
  'authored-note-memory-authority',
);

// Visit Questions links require an explicit, device-only permission separate from authored notes and Daily Report links.
export const visitQuestionsLinkMemoryDeviceOwner = createDeviceMemoryOwner(
  'visit-questions-link',
  'com.orot.mobile.visit-questions-link-memory-authority.v1',
  'visit-questions-link-memory-authority',
);
