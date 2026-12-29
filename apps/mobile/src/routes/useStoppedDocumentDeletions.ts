import { useEffect, useRef } from 'react';
import type { MedicalDocumentSourceRecord } from '../medicalDocuments/medicalDocumentImportService';
import { medicalDocumentCatalogClaim } from '../medicalDocuments/readMedicalDocumentForDisplay';
import {
  noteStoppedDeletions,
  subscribeStoppedDeletion,
} from '../storage/stoppedSourceDeletions';

type Rows = readonly MedicalDocumentSourceRecord[];

/** After a deletion that did not finish, the list on the screen closes that
 * document. The rows keep their identity, because they carry their owner. */
export function useStoppedDocumentDeletions(
  rows: Rows,
  publish: (rows: Rows, noted: Rows) => void,
) {
  const latest = useRef({ rows, publish });
  latest.current = { rows, publish };
  useEffect(
    () =>
      subscribeStoppedDeletion(() => {
        const listed = latest.current.rows;
        const claim = listed[0] && medicalDocumentCatalogClaim(listed[0]);
        if (!claim) return;
        noteStoppedDeletions(claim.repository, listed)
          .then(() => latest.current.publish(listed, [...listed]))
          .catch(() => undefined);
      }),
    [],
  );
}
