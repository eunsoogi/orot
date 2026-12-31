import type { DailyReportSourceRecord } from '@orot/domain';
import type { DailyReportLineage } from '../../storage/dailyReportStorageTypes';
import type { AnswerReads } from './answerReads';
import { stableJson } from './evidenceUtils';
import { parseVisitPhotoCitationId } from './visitConversationArtifactSource';

type Source = Pick<DailyReportSourceRecord, 'source' | 'recordId'>;
const identity = ({ source, recordId }: Source) =>
  stableJson([source, recordId]);

/** The stored records behind the facts that a report request holds. An event of
 * the system calendar has none. */
export function dailyReportReads(
  lineage: readonly Pick<
    DailyReportLineage,
    'source' | 'recordId' | 'kind' | 'localId'
  >[],
  sources: readonly Source[],
): AnswerReads {
  const read = new Set(sources.map(identity));
  return {
    records: [
      ...lineage
        .filter(row => read.has(identity(row)))
        .map(({ kind, localId }) => [kind, localId] as const),
      ...sources.flatMap(({ source, recordId }): AnswerReads['records'] => {
        if (source === 'meal') return [['meal_record', recordId]];
        const photo =
          source === 'conversation_image' &&
          parseVisitPhotoCitationId(recordId);
        return photo ? [['visit_conversation_photo', photo.replyId]] : [];
      }),
    ],
    periods: [],
  };
}
