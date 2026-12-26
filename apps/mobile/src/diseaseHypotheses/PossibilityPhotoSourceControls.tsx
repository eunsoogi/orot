import { useCallback, useEffect, useMemo, useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import { EvidenceSourceDetailScreen } from '../aiFeatures/integration/EvidenceSourceDetailScreen';
import { PersonalSourceSheet } from '../aiFeatures/integration/PersonalSourceSheet';
import { possibilityPhotoDisplay } from '../aiFeatures/integration/ownedPossibilityPhotoDisplay';
import { AppButton } from '../layout/AppButton';
import type { DiseaseHypothesisAnalysis } from './types';

const localReference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'display-only',
  sourceRevision: 'display-only',
  evidenceId: 'display-only',
  evidenceRevision: 'display-only',
  reviewState: 'unknown',
  effectiveTime: null,
  locator: {},
};

export type Display = NonNullable<ReturnType<typeof possibilityPhotoDisplay>>;

/** Confirm only stored metadata before offering controls. The physical JPEG is
 * deferred to the existing source screen and its protected read. */
export function PossibilityPhotoSourceControls({
  analysis,
  archived,
  disabled,
}: {
  analysis?: DiseaseHypothesisAnalysis;
  archived?: Display;
  disabled?: boolean;
}) {
  const display = useMemo(
    () => archived ?? possibilityPhotoDisplay(analysis),
    [analysis, archived],
  );
  const [ready, setReady] = useState<{ owner: Display; indices: number[] }>();
  const [selected, setSelected] = useState<{ owner: Display; index: number }>();
  useEffect(() => {
    if (!display) return;
    const controller = new AbortController();
    const retired = new Set<number>();
    const cleanups: Array<() => void> = [];
    Promise.all(
      display.photos.map(async (_photo, index) => {
        const read = await display.inspect(index, controller.signal);
        if (
          controller.signal.aborted ||
          read.status !== 'available' ||
          read.document.sourceKind !== 'conversation_evidence' ||
          !read.document.photo
        )
          return;
        const photo = read.document.photo;
        if (!photo.current()) return;
        cleanups.push(
          photo.subscribe(() => {
            retired.add(index);
            setReady(previous =>
              previous?.owner === display
                ? {
                    owner: display,
                    indices: previous.indices.filter(n => n !== index),
                  }
                : previous,
            );
          }),
        );
        return index;
      }),
    )
      .then(indices => {
        if (!controller.signal.aborted && display.current())
          setReady({
            owner: display,
            indices: indices.filter(
              (index): index is number =>
                index !== undefined && !retired.has(index),
            ),
          });
      })
      .catch(() => {});
    return () => {
      controller.abort();
      cleanups.forEach(remove => remove());
    };
  }, [display]);
  const index =
    display && selected?.owner === display ? selected.index : undefined;
  const close = () => setSelected(undefined);
  const readSource = useCallback(
    (_ref: EvidenceReference, signal: AbortSignal) =>
      index !== undefined && display
        ? display.open(index, signal)
        : Promise.resolve({ status: 'missing' } as const),
    [display, index],
  );
  if (!display || !display.current()) return null;
  return (
    <>
      {ready?.owner === display
        ? ready.indices.map(n => (
            <AppButton
              key={n}
              title={display.photos[n]!.label + ` (${n + 1})`}
              disabled={disabled}
              onPress={() => {
                if (!disabled && display.current())
                  setSelected({ owner: display, index: n });
              }}
              testID={`disease-conversation-photo-open-${n}`}
            />
          ))
        : null}
      {index === undefined ? null : (
        <PersonalSourceSheet
          visible
          close={close}
          testID="disease-photo-source-sheet"
        >
          <EvidenceSourceDetailScreen
            sheet
            reference={localReference}
            readSource={readSource}
            onBack={close}
          />
        </PersonalSourceSheet>
      )}
    </>
  );
}
