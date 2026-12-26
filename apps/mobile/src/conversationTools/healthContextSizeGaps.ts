/** Gap names a model sees when a period read is larger than one result can be. */
export const healthContextSizeGaps = {
  /** Whole topics are missing. Another read can ask for them. */
  topics: 'period_detail_exceeds_payload_limit_choose_fewer_topics_or_summary',
  /** One topic is cut at its end, and its `leftOut` says what is missing. */
  withinTopic: 'topic_exceeds_payload_limit_left_out_lists_the_rest',
} as const;
