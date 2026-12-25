import { STORAGE_TABLES } from '@orot/storage';

/** Everything that a saved memory or question can name as its source. */
export const rows = Object.keys(STORAGE_TABLES).filter(
  kind => kind !== 'transcript_segment',
);
export const conversation = [
  'conversation_photo',
  'conversation_user_statement',
];
export const results = [
  ...['generated_conversation', 'generated_summary', 'generated_research'],
];
/** A record from Apple Health is named by its sample, not by its row. */
export const sample = 'apple_health_sample';
const others = ['transcript_segment', sample, 'manual_history', 'meal_record'];
export const records = [...rows, ...others];
export const memory = 'reviewed_memory';
export const period = 'health_period';
export const sources = [
  ...[...rows, ...others, ...conversation, ...results],
  ...[memory, period],
];
