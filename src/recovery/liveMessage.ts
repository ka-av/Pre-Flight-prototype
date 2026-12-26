import { callApi } from '../engine/liveReview';
import { messageProblem, type RecoveryCase } from './recovery';

export interface Draft {
  text: string;
  /** The model that wrote it. Undefined means the template was used. */
  model?: string;
  /** Why the template was used in live mode. */
  fallback?: string;
}

const saved = new Map<string, Draft>();

/** Asks Gemini for a draft and falls back to the template if anything is off. */
export async function writeMessage(item: RecoveryCase, signal?: AbortSignal): Promise<Draft> {
  const key = `${item.order.id}:${item.kind}`;
  const earlier = saved.get(key);
  if (earlier) return earlier;
  const reply = await callApi('/api/message', { orderId: item.order.id, kind: item.kind }, signal);
  if ('error' in reply) return { text: item.message!, fallback: reply.error };
  const { message, model } = reply.data;
  if (typeof message !== 'string' || messageProblem(message, item)) return { text: item.message!, fallback: 'The AI draft failed the fact check' };
  const draft = { text: message, model: typeof model === 'string' ? model : 'Gemini' };
  saved.set(key, draft);
  return draft;
}
