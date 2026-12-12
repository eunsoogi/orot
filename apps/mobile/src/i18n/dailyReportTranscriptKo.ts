/** Recording transcripts in the Daily Summary's facts and source cards. */
export const dailyReportTranscriptKo = {
  'dailyReport.transcript': '녹음 전사 (녹음 {range} 구간): {text}',
  'dailyReport.source.transcript': '녹음 전사',
  'dailyReport.transcript.source': '녹음',
  'dailyReport.status.notIncluded': '반영 안 됨',
  'dailyReport.limit.recordingTranscriptUnavailable':
    '전사가 없는 녹음은 반영하지 않았어요. 녹음을 전사한 뒤 요약을 다시 만들면 반영돼요.',
  'dailyReport.limit.transcriptSegmentsOmitted':
    '전사 구간이 많아 앞부분 일부만 반영했어요.',
  'dailyReport.limit.transcriptSegmentUnreadable':
    '읽지 못한 전사 구간은 반영하지 않았어요.',
} as const;
