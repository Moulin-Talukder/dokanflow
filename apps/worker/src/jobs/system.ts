import { z } from 'zod';

export const pingJobDataSchema = z.object({
  /** ISO timestamp set by the producer, so the round trip can be measured. */
  sentAt: z.iso.datetime(),
});
export type PingJobData = z.infer<typeof pingJobDataSchema>;

export interface PingJobResult {
  pong: true;
  receivedAt: string;
  queueDelayMs: number;
}

/** Proves the producer → Redis → worker path end to end. Pure apart from the clock. */
export function answerPing(data: unknown, now: Date): PingJobResult {
  // Job payloads come from Redis, so validate them like any other input.
  const { sentAt } = pingJobDataSchema.parse(data);
  return {
    pong: true,
    receivedAt: now.toISOString(),
    queueDelayMs: Math.max(0, now.getTime() - Date.parse(sentAt)),
  };
}
