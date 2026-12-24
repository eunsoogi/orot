import type {
  LanguageModelProvider,
  ProviderInputType,
} from '@orot/model-runtime';
import type { OpenAIAccountSummary } from '../openai';

export interface ProviderSelection {
  readonly providerId: string;
  readonly modelId: string;
}

/** Remote candidates disclose only explicitly selected context after a separate confirmation. */
export type ProviderPrivacyBoundary = 'on-device' | 'selected-context-remote';

export type ProviderAvailability =
  | { readonly status: 'available' }
  | { readonly status: 'unavailable'; readonly message: string };

export interface ProviderSelectionOption {
  readonly provider: LanguageModelProvider;
  readonly modelId: string;
  readonly displayName: string;
  readonly privacyBoundary: ProviderPrivacyBoundary;
  readonly availability: ProviderAvailability;
  /** Declared by the exact catalog model, or by the live Apple availability result. */
  readonly contextWindowTokens?: number;
  readonly nativeContextAdmission?: true;
  /** Available local SDK has not yet reported a positive window. Never authorizes
   * native analysis, and never comes with an assumed size. */
  readonly nativeContextProbePending?: true;
  /** Set by adapters whose account plan declares no input window that can size
   * remote dialogue history, so history uses the default budget even if a
   * window is present. Feature code reads this instead of a provider id. */
  readonly defaultConversationHistoryBudget?: true;
  /** Exact data recipient named in consent. Options without it keep the established
   * Apple, PCC or ChatGPT recipient resolution. */
  readonly recipient?: string;
  /** Organization that bills usage for this option, shown before the user confirms. */
  readonly billingEntity?: string;
  /** Settings group for a connected API account; absent for Apple and ChatGPT rows. */
  readonly catalogGroup?: { readonly id: string; readonly title: string };
}

export interface ProviderSelectionRequirements {
  readonly inputTypes: readonly ProviderInputType[];
  readonly streaming?: boolean;
  readonly structuredOutput?: boolean;
  readonly toolCalling?: boolean;
}

/** Local display copy only; regular selection reads cannot consume it. */
export interface SavedSelectionTitle {
  readonly name: string;
  readonly epoch: string;
}

/** Catalog facts for text dispatch. These are never part of a consent identity.
 * A new credential cannot inherit search or steering from an older account. */
export interface SavedTextModel {
  readonly epoch: string;
  readonly contextWindowTokens?: number;
  readonly publicSearch?: true;
  readonly midTurnSteering?: true;
}

export interface ProviderSelectionStore {
  loadTextModel?(
    selection: ProviderSelection,
  ): Promise<SavedTextModel | undefined>;
  rememberTextModel?(
    selection: ProviderSelection,
    model: SavedTextModel,
    current: () => boolean,
  ): Promise<void>;
  subscribeChanges?(listener: () => void): () => void;
  loadTitle?(
    selection: ProviderSelection,
    epoch: string,
  ): Promise<string | undefined>;
  rememberTitle?(
    selection: ProviderSelection,
    title: SavedSelectionTitle,
    current: () => boolean,
  ): Promise<void>;
  load(): Promise<ProviderSelection | null>;
  save(selection: ProviderSelection): Promise<void>;
  clear(): Promise<void>;
}

/** Settings separates model choices from sign-in and sign-out actions. */
export type ProviderSelectionPresentation =
  'feature' | 'settings-provider' | 'settings-accounts';

export interface ChatGPTAccountSetup {
  readonly presentation: ProviderSelectionPresentation;
  readonly accounts: readonly OpenAIAccountSummary[];
  readonly selectedAccountID: string | null;
  readonly statusMessage: string;
  readonly statusIsError: boolean;
  readonly catalogRefreshIssue?: string;
  readonly actionTitle: string;
  readonly busy: boolean;
  readonly signingIn: boolean;
  readonly signingOut: boolean;
  readonly actionDisabled: boolean;
  readonly onAccountSelected: (issuedClientID: string) => void;
  readonly onRefreshCatalog?: () => void | Promise<void>;
  readonly onAction: () => void;
  readonly onSignOut: (issuedClientID: string) => void;
  readonly onCancelSignIn: () => void;
  readonly onOpenAccounts?: () => void;
}

export type ProviderSelectionResolution =
  | { readonly ok: true; readonly provider: LanguageModelProvider }
  | {
      readonly ok: false;
      readonly reason:
        | 'selection-required'
        | 'selection-unavailable'
        | 'provider-unavailable'
        | 'missing-capability';
      readonly message?: string;
    };
