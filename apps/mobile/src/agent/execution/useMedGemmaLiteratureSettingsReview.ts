import { useEffect, useRef } from 'react';
import {
  reviewMedGemmaLiteratureConsent,
  type MedGemmaLiteratureReviewScene,
} from './reviewMedGemmaLiteratureConsent';
import { useSettingsDisclosure } from './useSettingsDisclosure';

/** Only mount under the Settings native scene host. An absent native witness
 * does not show or save an approval and cannot identify an ordinary provider. */
export function useMedGemmaLiteratureSettingsReview(
  scene: MedGemmaLiteratureReviewScene | undefined,
) {
  const latest = useRef(scene);
  latest.current = scene;
  const pending = useRef<AbortController | null>(null);
  const { confirmDisclosure, cancelDisclosure, disclosureSheet } =
    useSettingsDisclosure();
  useEffect(
    () => () => {
      pending.current?.abort();
      cancelDisclosure();
    },
    [scene, cancelDisclosure],
  );
  async function review() {
    if (!scene || latest.current !== scene || pending.current) return false;
    const controller = new AbortController();
    pending.current = controller;
    try {
      return await reviewMedGemmaLiteratureConsent(
        {
          signal: scene.signal,
          isCurrent: () =>
            latest.current === scene &&
            !controller.signal.aborted &&
            scene.isCurrent(),
          subscribeInvalidation(listener) {
            controller.signal.addEventListener('abort', listener, {
              once: true,
            });
            const stop = scene.subscribeInvalidation(listener);
            return () => {
              controller.signal.removeEventListener('abort', listener);
              stop();
            };
          },
        },
        confirmDisclosure,
      );
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  return { review, disclosureSheet };
}
