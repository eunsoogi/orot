import { reportSourceEdited } from './savedReportSourceEdits';
import { visibleLegacySummaryPeriod } from './legacySummaryPeriodQuarantine';

/** Exact timestamp, or SQL NULL for a preexisting Daily body whose old shape
 * has no recorded timestamp. A different present value/corrupt body yields 0.
 * The metadata index retains this tri-state without reading saved prose. */
export function savedBodyTime(daily: string, identity = 'd.identity_key') {
  const standalone =
    "CASE WHEN json_type(r.result_json,'$.createdAt')='text' THEN json_extract(r.result_json,'$.createdAt')=r.created_at ELSE 0 END";
  const value = "json_type(r.result_json,'$.report.generatedAt')";
  const dailyTime = `CASE WHEN json_type(r.result_json,'$.report')='object'
    AND json_type(r.result_json,'$.context')='object'
    AND json_type(r.result_json,'$.lineage')='array'
    AND json_extract(r.result_json,'$.context.identity.key')=${identity}
    THEN CASE WHEN ${value}='text' THEN json_extract(r.result_json,'$.report.generatedAt')=r.created_at
      WHEN ${value} IS NULL OR ${value}='null' THEN NULL ELSE 0 END
    ELSE 0 END`;
  return `CASE WHEN json_valid(r.result_json) THEN ${daily === '0' ? standalone : daily === '1' ? dailyTime : `CASE WHEN ${daily} THEN ${dailyTime} ELSE ${standalone} END`} ELSE 0 END`;
}

/** The old loose display reader already showed an ordinary Daily without its
 * save-time field. This does not supply a timestamp, change the original
 * bytes, reopen an unverified period or admit new model/source use. A present
 * contradictory timestamp is never the absent-time legacy state. */
export const savedBodyDisplayTime = (time: string, daily: string) =>
  `((${time})=1 OR ((${daily}) AND (${time}) IS NULL AND (${visibleLegacySummaryPeriod})))`;
export const savedBodyMarked =
  'EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id=r.id)';
export const savedBodySourceReceipt = reportSourceEdited(
  'generated_summary',
  'r.id',
);
export const savedBodyStandaloneReceipt = `EXISTS (SELECT 1 FROM standalone_summary_body_receipts b WHERE b.summary_id=r.id AND b.source_revision=1)`;

/** A receipt proves an already committed display body, never new evidence use.
 * No receipt can reopen bytes whose own save time differs from the row. */
export const savedBodyAdmitted = (
  time: string,
  marked: string,
  receipt: string,
) => `(COALESCE((${time}),0) AND (NOT (${marked}) OR (${receipt})))`;
export function activeDailyBodyAdmission({
  identity = 'd.identity_key',
  display = true,
  receipt = savedBodySourceReceipt,
  marked = savedBodyMarked,
}: {
  identity?: string;
  display?: boolean;
  receipt?: string;
  marked?: string;
} = {}) {
  const time = savedBodyTime('1', identity);
  return savedBodyAdmitted(
    display ? savedBodyDisplayTime(time, '1') : time,
    marked,
    receipt,
  );
}
export function standaloneSavedBodyAdmission(
  receipt = true,
  standalone = true,
) {
  return savedBodyAdmitted(
    savedBodyTime('0'),
    savedBodyMarked,
    `(${receipt ? savedBodySourceReceipt : '0'} OR ${standalone ? `(CASE WHEN json_valid(r.result_json) THEN json_extract(r.result_json,'$.analysis.presentation')='symptom_summary' AND ${savedBodyStandaloneReceipt} ELSE 0 END)` : '0'})`,
  );
}
export const standaloneBodyAdmitted = standaloneSavedBodyAdmission();
