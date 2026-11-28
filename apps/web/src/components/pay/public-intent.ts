import { type PublicPaymentIntent, publicPaymentIntentSchema } from '@dokanflow/shared';
import { ApiRequestError } from '@/lib/api-error';
import { publicEnv } from '@/lib/env';

/** The public, unauthenticated view of a payment (the tran_id is the only key). */
export async function fetchPublicIntent(
  tranId: string,
  signal?: AbortSignal,
): Promise<PublicPaymentIntent> {
  const response = await fetch(
    `${publicEnv.NEXT_PUBLIC_API_URL}/payments/intents/${encodeURIComponent(tranId)}`,
    { headers: { accept: 'application/json' }, cache: 'no-store', ...(signal ? { signal } : {}) },
  );
  if (!response.ok) throw await ApiRequestError.fromResponse(response);
  return publicPaymentIntentSchema.parse(await response.json());
}
