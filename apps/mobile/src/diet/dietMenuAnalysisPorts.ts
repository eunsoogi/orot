import { createContext, useContext } from 'react';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import {
  agreeToMealMenuAutoAnalysis,
  declineMealMenuAutoAnalysis,
  type MealMenuAutoAnalysisStore,
} from './mealMenuAutoAnalysisSetting';
import type { MealMenuAnalysisAccess } from './mealMenuAnalysisAccess';
import {
  runMealMenuRecognition,
  type MealMenuPhotoProgress,
  type MealMenuRecognitionRun,
} from './mealMenuRecognition';
import {
  createMealMenuCatalogResolver,
  type ResolveMealMenuCatalog,
} from './mealMenuCatalog';
import type { MealMenuRecognitionConsent } from './mealMenuRecognitionConsent';
import {
  checkMealMenuRecognition,
  recognitionTarget,
  type MealMenuRecognitionGate,
  type MealMenuRecognitionTrigger,
  type SupportedPhotoInput,
} from './mealMenuRecognitionGate';
import type { MealMenuRecognitionPhotoSource } from './mealMenuRecognitionPhotos';
import type { captureMealMenuModel } from './mealMenuClassificationModel';
import type { MealMenuRecognitionStore } from './mealMenuRecognitionStore';

export interface DietMenuAnalysisRunInput {
  readonly mealIds: readonly string[];
  readonly photoInput: SupportedPhotoInput;
  readonly signal: AbortSignal;
  readonly access?: MealMenuAnalysisAccess;
  readonly onProgress?: (finished: number, total: number) => void;
  readonly onPhotos?: (progress: MealMenuPhotoProgress) => void;
}

/** What the 식단 screens need from the menu analysis engine (PR 5a), as one seam for tests. */
export interface DietMenuAnalysisPorts {
  check(trigger: MealMenuRecognitionTrigger): Promise<MealMenuRecognitionGate>;
  /** "동의하고 메뉴 찾기": records the receipt and turns automatic analysis on. */
  agree(
    input: SupportedPhotoInput,
    routeCurrent?: () => boolean,
  ): Promise<boolean>;
  /** "건너뛰기" on the consent step, or switching off in Settings. */
  decline(): Promise<void>;
  run(input: DietMenuAnalysisRunInput): Promise<MealMenuRecognitionRun>;
  /** The stored automatic analysis switch for Settings; `unasked` reads as off. */
  automatic(): Promise<boolean>;
  /** Calls back when the effective menu model changes; returns the unsubscribe. */
  subscribeModel(listener: () => void): () => void;
}

export interface DietMenuAnalysisDependencies {
  readonly resolveSelected: () => Promise<SelectedAiResolution>;
  readonly captureModel?: typeof captureMealMenuModel;
  readonly setting: MealMenuAutoAnalysisStore;
  readonly consent: MealMenuRecognitionConsent;
  readonly store: MealMenuRecognitionStore;
  readonly resolveCatalog?: ResolveMealMenuCatalog;
  readonly photos: MealMenuRecognitionPhotoSource;
  /**
   * Captured when a check resolves a model; the returned function turns false once the
   * selected model or account changes, so a run never sends to a different recipient.
   */
  readonly fence: () => () => boolean;
  readonly subscribeModel: (listener: () => void) => () => void;
}

export function createDietMenuAnalysisPorts(
  deps: DietMenuAnalysisDependencies,
): DietMenuAnalysisPorts {
  // Each resolved model keeps the fence taken when it was resolved.
  const fences = new WeakMap<SupportedPhotoInput, () => boolean>();
  return {
    async check(trigger) {
      const credentialFence = deps.fence();
      const model = deps.captureModel?.();
      const fence = () => credentialFence() && (model?.current() ?? true);
      const gate = await checkMealMenuRecognition({
        trigger,
        resolveSelected: model?.resolveSelected ?? deps.resolveSelected,
        setting: deps.setting,
        consent: deps.consent,
      });
      if ('input' in gate) {
        if (!fence()) return { status: 'unavailable' };
        fences.set(gate.input, fence);
      }
      return gate;
    },
    agree: (input, routeCurrent = () => true) =>
      agreeToMealMenuAutoAnalysis({
        store: deps.setting,
        consent: deps.consent,
        target: recognitionTarget(input),
        current: () => routeCurrent() && fences.get(input)?.() === true,
      }).catch(() => false),
    decline: () => declineMealMenuAutoAnalysis(deps.setting),
    run: ({ photoInput, ...run }) => {
      // The detail button also works while the switch is off, so only a switch that
      // was turned off during this run ends it.
      let startedOff: boolean | undefined;
      return runMealMenuRecognition({
        ...run,
        photoInput,
        consent: deps.consent,
        store: deps.store,
        resolveCatalog: deps.resolveCatalog,
        photos: deps.photos,
        isCurrent: fences.get(photoInput) ?? (() => false),
        async allowed() {
          const off = (await deps.setting.read()).state === 'off';
          startedOff ??= off;
          return startedOff || !off;
        },
      });
    },
    automatic: async () => {
      const stored = await deps.setting.read();
      return (
        stored.state === 'on' &&
        (await deps.consent.hasDigest(stored.grantedDigest))
      );
    },
    subscribeModel: deps.subscribeModel,
  };
}

let local: DietMenuAnalysisPorts | null = null;

/** The app's ports, loaded on first use so tests never touch Keychain or native modules. */
export function localDietMenuAnalysisPorts(): DietMenuAnalysisPorts {
  if (local) return local;
  const { capturePhotoModelCredentialFence, subscribePhotoModelCredentials } =
    require('../aiFeatures/integration/conversationModelPhotoInput') as typeof import('../aiFeatures/integration/conversationModelPhotoInput');
  const { captureMealMenuModel, subscribeMealMenuSelection } =
    require('./mealMenuClassificationModel') as typeof import('./mealMenuClassificationModel');
  const { mealMenuAutoAnalysisStore } =
    require('./mealMenuAutoAnalysisSetting') as typeof import('./mealMenuAutoAnalysisSetting');
  const { localMealMenuRecognitionConsent } =
    require('./mealMenuRecognitionConsent') as typeof import('./mealMenuRecognitionConsent');
  const { localMealMenuRecognitionStore } =
    require('./mealMenuRecognitionStore') as typeof import('./mealMenuRecognitionStore');
  const { nativeMealMenuRecognitionPhotos } =
    require('./mealMenuRecognitionPhotos') as typeof import('./mealMenuRecognitionPhotos');
  local = createDietMenuAnalysisPorts({
    resolveSelected: () => captureMealMenuModel().resolveSelected(),
    captureModel: captureMealMenuModel,
    setting: mealMenuAutoAnalysisStore,
    consent: localMealMenuRecognitionConsent(),
    store: localMealMenuRecognitionStore(),
    resolveCatalog: createMealMenuCatalogResolver(async () =>
      (
        await import('../nutritionReference/openBundledNutritionReference')
      ).openBundledNutritionReference(),
    ),
    photos: nativeMealMenuRecognitionPhotos,
    fence: capturePhotoModelCredentialFence,
    subscribeModel: listener => {
      const stopMenu = subscribeMealMenuSelection(listener);
      const stopAccount = subscribePhotoModelCredentials(listener);
      return () => {
        stopAccount();
        stopMenu();
      };
    },
  });
  return local;
}

export const DietMenuAnalysisContext = createContext<
  () => DietMenuAnalysisPorts
>(localDietMenuAnalysisPorts);

export function useDietMenuAnalysis(): DietMenuAnalysisPorts {
  return useContext(DietMenuAnalysisContext)();
}
