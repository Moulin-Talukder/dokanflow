import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { answerPing } from './system.js';

describe('answerPing', () => {
  it('answers a ping with the queue delay', () => {
    const result = answerPing(
      { sentAt: '2026-11-04T10:00:00.000Z' },
      new Date('2026-11-04T10:00:00.250Z'),
    );
    expect(result).toEqual({
      pong: true,
      receivedAt: '2026-11-04T10:00:00.250Z',
      queueDelayMs: 250,
    });
  });

  it('never reports a negative delay when clocks are skewed', () => {
    const result = answerPing(
      { sentAt: '2026-11-04T10:00:01.000Z' },
      new Date('2026-11-04T10:00:00.000Z'),
    );
    expect(result.queueDelayMs).toBe(0);
  });

  it('rejects an invalid payload', () => {
    expect(() => answerPing({ sentAt: 'yesterday' }, new Date())).toThrow(ZodError);
  });
});
