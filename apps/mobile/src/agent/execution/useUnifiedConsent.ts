import type { ProviderSelection } from '../../providers/selection/types';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { useModelSettingsServices } from './ModelSettingsServices';
import {
  overseasTransferSelected,
  selectOverseasTransfer,
} from './overseasTransferSelection';
import type { RemainingConsentsInput } from './remainingConsents';
import { useSettingsConsentReadServices } from './SettingsConsentReadServices';
import { unifiedConsent, type ConsentPart } from './unifiedConsent';
import { useSettingsDisclosure } from './useSettingsDisclosure';

/** Stores a choice and the consents of the same tap: all of them, or it throws and
 * everything is as it was before. */
export type SettingsStore = (
  current: () => boolean,
  write?: () => Promise<void>,
) => Promise<void>;

/** Asks once, before a save, for every consent that the saved settings still lack. */
export function useUnifiedConsent() {
  const { remainingConsents, captureSave } = useModelSettingsServices();
  const transferSelected =
    useSettingsConsentReadServices().overseasTransferSelected ??
    overseasTransferSelected;
  const { reviewDisclosure, cancelDisclosure, disclosureSheet } =
    useSettingsDisclosure(true);
  return {
    cancelDisclosure,
    disclosureSheet,
    /**
     * Resolves `null` when nothing may be saved. `agreed` is false when a choice that
     * sends nothing itself is saved without the consents.
     */
    async ask(
      input: RemainingConsentsInput & {
        /** What the choice being saved sends out itself. */
        readonly own?: readonly ConsentPart[];
        /** Whether that choice needs a transfer. */
        readonly sends: boolean;
        /** The model being saved; a voice pair has a record of its own. */
        readonly choice?: ProviderSelection;
        readonly store?: object;
      },
    ): Promise<{
      readonly agreed: boolean;
      readonly store: SettingsStore;
    } | null> {
      const { own = [], sends, store: owner, choice, ...scope } = input;
      const { signal, isCurrent, saving } = scope;
      const [known, rest] = await Promise.all([
        transferSelected().catch(() => undefined),
        remainingConsents?.(scope, owner) ?? [],
      ]);
      // An unreadable choice counts as not selected, as it does for every send.
      const selected = known === true;
      const consent = unifiedConsent([...own, ...rest], selected);
      if (signal.aborted || !isCurrent()) return null;
      const decision = consent.summary
        ? await reviewDisclosure(consent.summary, signal, !sends)
        : 'approve';
      if (!isCurrent() || decision === 'cancel') return null;
      const agreed = decision === 'approve';
      // The overseas choice is only selected by a sheet that showed it.
      const selectsOverseas = agreed && consent.summary !== null && !selected;
      return {
        agreed,
        async store(current, write) {
          // Nothing was agreed to, so there is only the choice itself.
          if (!agreed || !consent.summary) return write?.();
          let selecting = false;
          const undo = await captureSave?.(saving, choice, owner);
          try {
            await write?.();
            await consent.grant(current);
            if (!selectsOverseas) return;
            // Last: no interruption before this opens a transfer that was blocked.
            if (!current()) throw new Error('Settings decision cancelled');
            selecting = true;
            await selectOverseasTransfer();
          } catch (error) {
            // A write that reports a failure may still have been stored.
            if (selecting && known === false)
              await unifiedConsentChoicesStore
                .choose({ overseasTransfer: false })
                .catch(() => undefined);
            await undo?.();
            throw error;
          }
        },
      };
    },
  };
}
