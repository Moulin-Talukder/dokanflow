import { z } from 'zod';

/** Response of GET /api/health/live. Says only that the process is serving requests. */
export const livenessResponseSchema = z.object({
  status: z.literal('ok'),
});
export type LivenessResponse = z.infer<typeof livenessResponseSchema>;

/**
 * Response of GET /api/health: whether the API can reach what it depends on. The endpoint
 * is public, so it does not say which dependency failed; the API's log does.
 */
export const readinessResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
});
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;
