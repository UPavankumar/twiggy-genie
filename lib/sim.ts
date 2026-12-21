import { one, q } from './db';
import { ORDER_STAGES, OrderStage } from './domain';

export type Advanceable = {
  id: string;
  status: string;
  placed_at: string;
  eta_minutes: number;
};

/** Demo knob: SIM_SPEED=20 makes a 30 minute delivery land in 90 seconds. */
function speed(): number {
  const v = Number(process.env.SIM_SPEED || '1');
  return Number.isFinite(v) && v > 0 ? v : 1;
}

/** Where the order should be, given how long ago it was placed. */
export function stageFor(elapsedMinutes: number, eta: number): OrderStage {
  const pct = elapsedMinutes / Math.max(1, eta);
  if (pct >= 1) return 'DELIVERED';
  if (pct >= 0.65) return 'OUT_FOR_DELIVERY';
  if (pct >= 0.25) return 'PREPARING';
  if (pct >= 0.05) return 'ACCEPTED';
  return 'PLACED';
}

/**
 * The status simulator. There is no background worker (the app runs on
 * serverless functions), so every read of an order advances it to the stage its
 * elapsed time implies, and records the stages it passed through.
 */
export async function advanceOrder<T extends Advanceable>(order: T): Promise<T> {
  if (order.status === 'CANCELLED' || order.status === 'DELIVERED') {
    return order;
  }
  const placed = new Date(order.placed_at).getTime();
  const elapsed = ((Date.now() - placed) / 60000) * speed();
  const target = stageFor(elapsed, order.eta_minutes);
  const from = ORDER_STAGES.indexOf(order.status as OrderStage);
  const to = ORDER_STAGES.indexOf(target);
  if (to > from) {
    await q(`update orders set status = $2, updated_at = now() where id = $1`, [order.id, target]);
    const passed = ORDER_STAGES.slice(from + 1, to + 1);
    for (const stage of passed) {
      await q(`insert into order_events (order_id, status) values ($1, $2)`, [order.id, stage]);
    }
    order.status = target;
  }
  return order;
}

export async function advanceOrderById(id: string): Promise<Advanceable | null> {
  const row = await one<Advanceable>(`select id, status, placed_at, eta_minutes from orders where id = $1`, [id]);
  if (!row) return null;
  return advanceOrder(row);
}
