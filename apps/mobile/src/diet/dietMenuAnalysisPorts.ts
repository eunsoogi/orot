import { createContext, useContext } from 'react';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import {
  isMealMenuAutoAnalysisOn,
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
  type MealMenuRecognitionGate,
  type MealMenuRecognitionTrigger,
  type SupportedPhotoInput,
} from './mealMenuRecognitionGate';
import type { MealMenuRecognitionPhotoSource } from './mealMenuRecognitionPhotos';
import type { captureMealMenuModel } from './mealMenuClassificationModel';
import type { MealMenuRecognitionStore } from './mealMenuRecognitionStore';

export interface DietMenuAnalysisRunInput {
  /** A registration never sends while automatic analysis is off. */
  readonly trigger?: MealMenuRecognitionTrigger;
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
  run(input: DietMenuAnalysisRunInput): Promise<MealMenuRecognitionRun>;
  /** The automatic analysis switch for Settings; nothing stored reads as on. */
  automatic(): Promise<boolean>;
  /** The person's choice. It neither asks for nor changes any consent. */
  setAutomatic(on: boolean): Promise<void>;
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
    run: ({ photoInput, trigger, ...run }) => {
      const switchedOff = async () =>
        (await deps.setting.read()).state === 'off';
      // The detail button also works while the switch is off, so only a switch that was
      // turned off during its run ends it. The state is read now, before any photo is
      // prepared; an unreadable one counts as on, so a switch that is off later stops.
      const startedOff =
        trigger === 'registration'
          ? Promise.resolve(false)
          : switchedOff().catch(() => false);
      return runMealMenuRecognition({
        ...run,
        photoInput,
        consent: deps.consent,
        store: deps.store,
        resolveCatalog: deps.resolveCatalog,
        photos: deps.photos,
        isCurrent: fences.get(photoInput) ?? (() => false),
        allowed: async () => (await startedOff) || !(await switchedOff()),
      });
    },
    automatic: () =>
      isMealMenuAutoAnalysisOn({ store: deps.setting, consent: deps.consent }),
    setAutomatic: on => deps.setting.write(on),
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
