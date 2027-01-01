import type { ExecutionConsentPort } from '@orot/agent-runtime';
import {
  authorizeAnalysisPhotos,
  type PhotoSelection,
} from '../agent/execution/analysisPhotoAuthorization';
import { keepSettingsConsent } from '../agent/execution/settingsConsentScope';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { openConversationPhotoReview } from '../storage/conversationPhotoReview';
import type { PhotoPeriod } from '../storage/conversationStoredPhotoLinks';
import {
  newPhotoAnalysisKind,
  type PhotoAnalysisTarget,
} from './analysisExclusions';
import {
  CONVERSATION_PHOTO_BUNDLE_MAX,
  photoReadCap,
} from './conversationReviewLimits';
import {
  collectConversationImages,
  conversationImageInstruction,
  type PhotoBudget,
  type PhotoObservation,
  type PhotoPresentation,
} from './conversationImageObservations';

type PhotoAnalysis<T> = {
  readonly target: PhotoAnalysisTarget;
  /** The caller supplies its local day or reviewed period and existing budget. */
  readonly period: PhotoPeriod;
  readonly budget: PhotoBudget;
  readonly selected: PhotoSelection;
  readonly resolveImages?: () => Promise<PhotoSelection>;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  /** A reviewed feature may narrow the period by owned attachment identity.
   * The model never supplies a path, opens a file or chooses a destination. */
  readonly includes: (reply: string, date: string) => boolean;
  /** Only bounded, untrusted visual evidence, its app-side sources and the
   * local omission line are available here. The caller authorizes its own
   * remaining text inputs. */
  readonly generate: (
    observations: readonly PhotoObservation[],
    presentation: PhotoPresentation,
    /** False once the image grant was withdrawn: nothing built from these
     * photos may be sent any more. A reply already received is unaffected. */
    maySend: () => boolean,
  ) => Promise<T>;
};

/** Every text request that carries photo observations also needs the image
 * grant they were read under. */
export function consentWithPhotoGrant(
  consent: ExecutionConsentPort,
  maySend: () => boolean,
): ExecutionConsentPort {
  return keepSettingsConsent(consent, {
    authorize: async request =>
      maySend() ? consent.authorize(request) : ('renewal_required' as const),
    isAuthorizationCurrent: request =>
      maySend() && (consent.isAuthorizationCurrent?.(request) ?? true),
    subscribeAuthorizationInvalidation: (request, invalidated) =>
      consent.subscribeAuthorizationInvalidation?.(request, invalidated) ??
      (() => undefined),
  });
}

/**
 * Common image step for new analyses. One ordered request per usable bundle.
 * Unavailable optional images never renew consent or interrupt text generation.
 * Return nothing when the step ended before generation; the caller then goes on
 * without photos.
 */
export async function runWithConversationPhotos<T>(
  input: PhotoAnalysis<T>,
): Promise<{ readonly value: T } | undefined> {
  const { signal, isCurrent, selected, generate, includes } = input;
  const target = { ...input.target };
  const kind = newPhotoAnalysisKind(target);
  if (!kind || signal.aborted || !isCurrent()) return;
  const protection = createNativeProtectedDataWitness();
  if (!protection?.isForeground()) return;
  const collected = collectConversationImages(input.budget);
  const controller = new AbortController();
  const stop = () => controller.abort();
  const stops: (() => void)[] = [];
  const current = () =>
    !signal.aborted &&
    !controller.signal.aborted &&
    isCurrent() &&
    protection.isForeground();
  const protectedNow = async () =>
    current() && (await protection.confirmAvailable()) && current();
  const release = () => {
    signal.removeEventListener('abort', stop);
    for (const dispose of stops.splice(0).reverse()) dispose();
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    stops.push(protection.subscribeToLoss(stop));
    if (!(await protectedNow())) return;
    const archive = await openConversationPhotoReview(input.period, current);
    if (!archive || !archive.owned()) return;
    const groups = archive.groups.filter(
      group =>
        !group.direct ||
        kind === 'daily_report' ||
        includes(group.direct.reply, group.date),
    );
    const route =
      collected.remaining() && groups.some(group => group.direct)
        ? await authorizeAnalysisPhotos(
            selected,
            kind,
            controller.signal,
            input.resolveImages,
          )
        : undefined;
    const ready = route?.status === 'ready' ? route : undefined;
    if (ready) stops.push(ready.subscribe(stop));
    const active = () => archive.owned() && (!ready || ready.current());
    const verify = async () => {
      if (
        !active() ||
        (ready && !(await ready.recheck())) ||
        !(await protectedNow())
      )
        return false;
      return active();
    };
    // Choose first, then send. Daily Summary keeps attachment order within its
    // day. A reviewed period spends the image budget on the most recently
    // attached images, and the chosen ones still go out in attachment order.
    const chosen = new Map<
      (typeof groups)[number],
      { images: readonly string[]; read: number }
    >();
    let left = collected.remaining();
    // Reserve a whole bundle before opening one, so even a bundle whose stored
    // count is wrong cannot push the local read past the decided cap.
    const cap = photoReadCap(left);
    let opened = 0;
    const order = kind === 'daily_report' ? groups : [...groups].reverse();
    for (const group of order) {
      if (!active()) return;
      if (!group.direct) {
        collected.omit(group, 'missing');
        continue;
      }
      if (!left || opened + CONVERSATION_PHOTO_BUNDLE_MAX > cap) {
        collected.omit(group, 'budget');
        continue;
      }
      if (!route || route.status !== 'ready') {
        collected.omit(group, route?.status ?? 'unavailable');
        continue;
      }
      if (!(await protectedNow()) || !active()) return;
      const images = await archive.read(group.direct, active);
      if (!active()) return;
      opened += images?.length ?? 0;
      if (
        !images ||
        images.length > CONVERSATION_PHOTO_BUNDLE_MAX ||
        (group.photoCount !== undefined && images.length !== group.photoCount)
      ) {
        collected.omit(group, 'missing');
        continue;
      }
      // A bundle is one protected file, so it is read whole. Only the images
      // within the remaining budget are kept; the rest are dropped here.
      const take = Math.min(images.length, left);
      chosen.set(group, { images: images.slice(0, take), read: images.length });
      left -= take;
    }
    for (const group of groups) {
      const plan = chosen.get(group);
      if (!group.direct || !plan || !ready) continue;
      if (!active()) return;
      if (!collected.remaining()) {
        collected.omit(group, 'budget');
        continue;
      }
      // Slice only references. The protected JPEG strings are never changed,
      // copied to files or attached to a text, memory or search request.
      const { images, read } = plan;
      const jpegBase64s = Object.freeze(images.slice(0, collected.remaining()));
      if (!(await verify())) return;
      const proof = await archive.beforeDispatch(group.direct);
      if (!active()) return;
      if (!proof) {
        collected.omit(group, 'missing');
        continue;
      }
      const reply = await ready.port.send({
        jpegBase64s,
        prompt: conversationImageInstruction(kind),
        signal: controller.signal,
        isCurrent: () => active() && proof.current(),
      });
      if (!active()) return;
      if (reply.status === 'cancelled') {
        if (proof.current()) return;
        collected.omit(group, 'missing');
        continue;
      }
      collected.record(
        group,
        read,
        jpegBase64s.length,
        reply.status === 'text' ? reply.text : undefined,
      );
    }
    const presentation = await collected.presentation(target);
    if (!active() || !(await protectedNow())) return;
    release();
    const { observations } = collected;
    return {
      value: await generate(
        observations,
        presentation,
        () => !observations.length || !ready || ready.current(),
      ),
    };
  } finally {
    release();
  }
}
