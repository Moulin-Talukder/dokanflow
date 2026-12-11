import { describe, expect, it } from 'vitest';
import { rebaseSnapshot, type SnapshotTables } from './demo-snapshot.js';

const DHAKA = 'Asia/Dhaka';
const takenAt = new Date('2026-12-01T14:00:00Z'); // 20:00 in Dhaka

/** Two sales on the last day (10:00 and 19:00); the first was voided at 19:30. */
function snapshot(): SnapshotTables {
  const sale = (id: string, invoice: number, at: string, voidedAt: string | null = null) => ({
    id,
    invoice_no: invoice,
    created_at: at,
    voided_at: voidedAt,
  });
  return {
    categories: [],
    products: [{ id: 'p', created_at: '2026-11-01T00:00:00+00:00' }],
    customers: [],
    stock_movements: [
      { id: 'opening', reference_id: null, created_at: '2026-11-01T00:00:00+00:00' },
      { id: 'm1', reference_id: 's1', created_at: '2026-12-01T04:00:00+00:00' },
      { id: 'm2', reference_id: 's2', created_at: '2026-12-01T13:00:00+00:00' },
      { id: 'void1', reference_id: 's1', created_at: '2026-12-01T13:30:00+00:00' },
    ],
    sales: [
      sale('s1', 7, '2026-12-01T04:00:00+00:00', '2026-12-01T13:30:00+00:00'),
      sale('s2', 8, '2026-12-01T13:00:00+00:00'),
    ],
    sale_items: [
      { id: 'i1', sale_id: 's1' },
      { id: 'i2', sale_id: 's2' },
    ],
    sale_payments: [{ id: 'x2', sale_id: 's2', created_at: '2026-12-01T13:00:00+00:00' }],
    due_payments: [{ id: 'd1', created_at: '2026-12-01T13:45:00+00:00' }],
    customer_ledger_entries: [
      { id: 'l1', sale_id: null, due_payment_id: 'd1', created_at: '2026-12-01T13:45:00+00:00' },
    ],
    invoice_counters: [{ last_value: 8 }],
  };
}

describe('rebaseSnapshot', () => {
  it('moves everything by whole days and keeps the time of day', () => {
    const moved = rebaseSnapshot(snapshot(), takenAt, new Date('2026-12-11T15:00:00Z'), DHAKA);
    expect(moved.sales.map((s) => s.created_at)).toEqual([
      '2026-12-11T04:00:00.000Z',
      '2026-12-11T13:00:00.000Z',
    ]);
    expect(moved.products[0]?.created_at).toBe('2026-11-11T00:00:00.000Z');
    expect(moved.invoice_counters).toEqual([{ last_value: 8 }]);
  });

  it('leaves out what has not happened yet, with everything that belongs to it', () => {
    const now = new Date('2026-12-11T06:00:00Z'); // noon in Dhaka
    const moved = rebaseSnapshot(snapshot(), takenAt, now, DHAKA);
    expect(moved.sales.map((s) => s.id)).toEqual(['s1']);
    expect(moved.sale_items.map((s) => s.id)).toEqual(['i1']);
    expect(moved.sale_payments).toEqual([]);
    expect(moved.due_payments).toEqual([]);
    expect(moved.customer_ledger_entries).toEqual([]);
    expect(moved.invoice_counters).toEqual([{ last_value: 7 }]);
    // The void belongs to a kept sale, so it stays, but not in the future.
    expect(moved.stock_movements.map((m) => m.id)).toEqual(['opening', 'm1', 'void1']);
    expect(moved.stock_movements[2]?.created_at).toBe(now.toISOString());
    expect(moved.sales[0]?.voided_at).toBe(now.toISOString());
  });

  it('counts days in the shop’s zone: one second after midnight is a new day', () => {
    const before = rebaseSnapshot(snapshot(), takenAt, new Date('2026-12-01T17:59:59Z'), DHAKA);
    const after = rebaseSnapshot(snapshot(), takenAt, new Date('2026-12-01T18:00:01Z'), DHAKA);
    expect(before.sales).toHaveLength(2);
    expect(after.sales).toHaveLength(0);
    expect(after.products[0]?.created_at).toBe('2026-11-02T00:00:00.000Z');
  });
});
