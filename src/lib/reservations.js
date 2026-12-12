import { isSupabaseConfigured, supabase } from './supabase';
import { withNetworkGuard } from './security';

/**
 * Submit a durable, idempotent timepiece reservation via Supabase RPC.
 * Ensures callers never confirm or clear the cart without a committed server record.
 */
export async function submitTimepieceReservation({ items, customer, idempotencyKey }) {
  if (!isSupabaseConfigured || !supabase) {
    return {
      ok: false,
      error: 'Reservation service is not configured. Your basket has been preserved.',
    };
  }

  try {
    const payloadItems = items.map((item) => ({
      productId: item.productId,
      variantId: item.variantId,
      quantity: item.quantity,
    }));

    const { data, error } = await withNetworkGuard(
      supabase.rpc('create_timepiece_reservation', {
        p_items: payloadItems,
        p_customer: {
          fullName: customer.fullName,
          email: customer.email,
          phone: customer.phone || null,
          shippingAddress: customer.shippingAddress,
          cityPostal: customer.cityPostal || null,
        },
        p_idempotency_key: idempotencyKey,
      }),
      15000
    );

    const reservation = Array.isArray(data) ? data[0] : data;
    if (error || !reservation?.reservation_number) {
      return {
        ok: false,
        error: error?.message || 'Unable to record reservation. Your basket has been preserved.',
      };
    }

    return { ok: true, reservation };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to reach reservation service. Your basket has been preserved.',
    };
  }
}
