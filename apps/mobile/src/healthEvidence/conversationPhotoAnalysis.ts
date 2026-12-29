import {
  authorizeAnalysisPhotos,
  type PhotoSelection,
} from '../agent/execution/analysisPhotoAuthorization';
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
   * remaining text inputs and gates any save on the live image lease. */
  readonly generate: (
    observations: readonly PhotoObservation[],
    signal: AbortSignal,
    presentation: PhotoPresentation,
    current: () => boolean,
    /** Recheck every used photo, its owner and the image grant before a
     * save. A failed recheck retires `current` for the rest of the run. */
    reprove: () => Promise<boolean>,
  ) => Promise<T>;
  /** A result that ended with a reason and holds no content to publish. It
   * needs no last photo proof, and a failed proof must not replace the reason. */
  readonly endedWithReason?: (result: T) => boolean;
  /** Synchronous handoff to the feature's publication owner after reproof. */
  readonly publish: (result: T, presentation: PhotoPresentation) => boolean;
};

/**
 * Common image step for new analyses. One ordered request per usable bundle.
 * Unavailable optional images never renew consent or interrupt text generation.
 * Return false for a retired run so a caller cannot save its late result.
 */
export async function runWithConversationPhotos<T>(input: PhotoAnalysis<T>) {
  const { signal, isCurrent, selected, generate, publish, includes } = input;
  const target = { ...input.target };
  const kind = newPhotoAnalysisKind(target);
  if (!kind || signal.aborted || !isCurrent()) return false;
  const protection = createNativeProtectedDataWitness();
  if (!protection?.isForeground()) return false;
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
  signal.addEventListener('abort', stop, { once: true });
  try {
    stops.push(protection.subscribeToLoss(stop));
    if (!(await protectedNow())) return false;
    const archive = await openConversationPhotoReview(input.period, current);
    if (!archive || !archive.owned()) return false;
    stops.push(archive.subscribe(stop));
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
        !(await protectedNow()) ||
        !active()
      )
        return;
      return archive.recheck();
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
      if (!active()) return false;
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
      if (!(await protectedNow()) || !active()) return false;
      const images = await archive.read(group.direct, active);
      if (!active()) return false;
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
      if (!plan || !route || route.status !== 'ready') continue;
      if (!active()) return false;
      if (!collected.remaining()) {
        collected.omit(group, 'budget');
        continue;
      }
      // Slice only references. The protected JPEG strings are never changed,
      // copied to files or attached to a text, memory or search request.
      const { images, read } = plan;
      const jpegBase64s = Object.freeze(images.slice(0, collected.remaining()));
      const proof = await verify();
      const release = proof?.watch(stop);
      if (!release || !proof) return false;
      try {
        const admitted = () => active() && proof.current();
        if (!admitted()) return false;
        const reply = await route.port.send({
          jpegBase64s,
          prompt: conversationImageInstruction(kind),
          signal: controller.signal,
          isCurrent: admitted,
        });
        if (!admitted() || reply.status === 'cancelled') return false;
        collected.record(
          group,
          read,
          jpegBase64s.length,
          reply.status === 'text' ? reply.text : undefined,
        );
      } finally {
        release();
      }
    }
    const presentation = await collected.presentation(target);
    if (!(await verify())?.current() || !active()) return false;
    let retired = false;
    const live = () => !retired && current() && active();
    const reprove = async () => {
      const proof = live() ? await verify() : undefined;
      if (!proof?.current() || !live()) retired = true;
      return !retired;
    };
    const value = await generate(
      collected.observations,
      controller.signal,
      presentation,
      live,
      reprove,
    );
    if (input.endedWithReason?.(value)) return false;
    // The final proof also retires the run's `current` for a late reader.
    if (!(await reprove())) return false;
    return publish(value, presentation);
  } finally {
    signal.removeEventListener('abort', stop);
    for (const dispose of stops.reverse()) dispose();
  }
}
