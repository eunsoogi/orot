import { useModelSettingsServices } from './ModelSettingsServices';
import { settleMealRecordSharing } from './mealRecordSharing';
import {
  overseasTransferSelected,
  selectOverseasTransfer,
} from './overseasTransferSelection';
import type { RemainingConsentsInput } from './remainingConsents';
import { useSettingsConsentReadServices } from './SettingsConsentReadServices';
import { unifiedConsent, type ConsentPart } from './unifiedConsent';
import { useSettingsDisclosure } from './useSettingsDisclosure';

type Grant = (current: () => boolean) => Promise<void>;

/** Asks once, before a save, for every consent that the saved settings still lack. */
export function useUnifiedConsent() {
  const { remainingConsents } = useModelSettingsServices();
  const transferSelected =
    useSettingsConsentReadServices().overseasTransferSelected ??
    overseasTransferSelected;
  const { reviewDisclosure, cancelDisclosure, disclosureSheet } =
    useSettingsDisclosure();
  return {
    cancelDisclosure,
    disclosureSheet,
    /**
     * Resolves `null` when nothing may be saved. `agreed` is false when a choice that
     * sends nothing itself is saved without the consents. `grant` stores the agreed
     * ones once the choice was saved, and the overseas choice after all of them: a save
     * that fails never opens a transfer that was blocked before it.
     */
    async ask(
      input: RemainingConsentsInput & {
        /** What the choice being saved sends out itself. */
        readonly own?: readonly ConsentPart[];
        /** Whether that choice needs a transfer. */
        readonly sends: boolean;
        readonly store?: object;
      },
    ): Promise<{ readonly agreed: boolean; readonly grant: Grant } | null> {
      const { own = [], sends, store, ...scope } = input;
      const { signal, isCurrent } = scope;
      const [selected, rest] = await Promise.all([
        transferSelected().catch(() => false),
        remainingConsents?.(scope, store) ?? [],
      ]);
      const consent = unifiedConsent([...own, ...rest], selected);
      if (signal.aborted || !isCurrent()) return null;
      if (!consent.summary) return { agreed: true, grant: consent.grant };
      const decision = await reviewDisclosure(consent.summary, signal, !sends);
      if (!isCurrent() || decision === 'cancel') return null;
      if (decision !== 'approve')
        return { agreed: false, grant: async () => undefined };
      return {
        agreed: true,
        async grant(current) {
          await consent.grant(current);
          // Ticked again on this sheet; the stored choice already says the same.
          if (selected) return;
          if (!current()) throw new Error('Settings decision cancelled');
          await settleMealRecordSharing();
          await selectOverseasTransfer();
        },
      };
    },
  };
}
