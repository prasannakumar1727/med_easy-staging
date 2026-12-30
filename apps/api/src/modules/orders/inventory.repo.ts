import { Tx } from '../../database/db';
import { allocateFefo, BatchLike } from '@med-easy/shared';
import { AppError } from '../../common/errors';

interface BatchRow {
  id: string;
  expiryDate: Date;
  quantityOnHand: number;
  quantityReserved: number;
  recalled: boolean;
}

/**
 * Reserves stock FEFO inside the caller's transaction. Batch rows are locked with
 * SELECT ... FOR UPDATE so concurrent checkouts serialise per listing and can never
 * reserve the same final unit twice.
 */
export async function reserveStock(
  c: Tx,
  listingId: string,
  qty: number,
  orderItemId: string,
  now = new Date(),
) {
  const rows = (
    await c.query<BatchRow>(
      `SELECT id, "expiryDate", "quantityOnHand", "quantityReserved", recalled FROM inventory_batches
      WHERE "listingId"=$1 ORDER BY "expiryDate" ASC, id FOR UPDATE`,
      [listingId],
    )
  ).rows;
  const batches: BatchLike[] = rows.map((r) => ({ ...r, expiryDate: new Date(r.expiryDate) }));
  const alloc = allocateFefo(batches, qty, now);
  if (!alloc)
    throw new AppError(
      409,
      'INSUFFICIENT_STOCK',
      'Not enough stock available for one of the items',
    );
  for (const a of alloc) {
    await c.query(
      `UPDATE inventory_batches SET "quantityReserved"="quantityReserved"+$2 WHERE id=$1`,
      [a.batchId, a.quantity],
    );
    await c.query(
      `INSERT INTO stock_reservations ("batchId","orderItemId",quantity) VALUES ($1,$2,$3)`,
      [a.batchId, orderItemId, a.quantity],
    );
    await c.query(
      `INSERT INTO stock_movements ("batchId",type,quantity,"refType","refId") VALUES ($1,'RESERVE',$2,'order_item',$3)`,
      [a.batchId, a.quantity, orderItemId],
    );
  }
}

/** Releases ACTIVE reservations of an order exactly once (status-guarded, so duplicates are no-ops). */
export async function releaseOrderStock(c: Tx, orderId: string): Promise<number> {
  const rel = (
    await c.query<{ id: string; batchId: string; quantity: number; orderItemId: string }>(
      `UPDATE stock_reservations r SET status='RELEASED', "releasedAt"=now()
       FROM order_items i WHERE r."orderItemId"=i.id AND i."orderId"=$1 AND r.status='ACTIVE'
     RETURNING r.id, r."batchId", r.quantity, r."orderItemId"`,
      [orderId],
    )
  ).rows;
  for (const r of rel) {
    await c.query(
      `UPDATE inventory_batches SET "quantityReserved"="quantityReserved"-$2 WHERE id=$1`,
      [r.batchId, r.quantity],
    );
    await c.query(
      `INSERT INTO stock_movements ("batchId",type,quantity,"refType","refId") VALUES ($1,'RELEASE',$2,'order_item',$3)`,
      [r.batchId, r.quantity, r.orderItemId],
    );
  }
  return rel.length;
}

/** Releases ACTIVE reservations of a single fulfilment exactly once (status-guarded). */
export async function releaseFulfilmentStock(c: Tx, fulfilmentId: string): Promise<number> {
  const rel = (
    await c.query<{ id: string; batchId: string; quantity: number; orderItemId: string }>(
      `UPDATE stock_reservations r SET status='RELEASED', "releasedAt"=now()
       FROM order_items i WHERE r."orderItemId"=i.id AND i."fulfilmentId"=$1 AND r.status='ACTIVE'
     RETURNING r.id, r."batchId", r.quantity, r."orderItemId"`,
      [fulfilmentId],
    )
  ).rows;
  for (const r of rel) {
    await c.query(
      `UPDATE inventory_batches SET "quantityReserved"="quantityReserved"-$2 WHERE id=$1`,
      [r.batchId, r.quantity],
    );
    await c.query(
      `INSERT INTO stock_movements ("batchId",type,quantity,"refType","refId") VALUES ($1,'RELEASE',$2,'order_item',$3)`,
      [r.batchId, r.quantity, r.orderItemId],
    );
  }
  return rel.length;
}

/** Releases ACTIVE reservations of a single order item exactly once (status-guarded). */
export async function releaseOrderItemStock(c: Tx, orderItemId: string): Promise<number> {
  const rel = (
    await c.query<{ id: string; batchId: string; quantity: number; orderItemId: string }>(
      `UPDATE stock_reservations r SET status='RELEASED', "releasedAt"=now()
       WHERE r."orderItemId"=$1 AND r.status='ACTIVE'
     RETURNING r.id, r."batchId", r.quantity, r."orderItemId"`,
      [orderItemId],
    )
  ).rows;
  for (const r of rel) {
    await c.query(
      `UPDATE inventory_batches SET "quantityReserved"="quantityReserved"-$2 WHERE id=$1`,
      [r.batchId, r.quantity],
    );
    await c.query(
      `INSERT INTO stock_movements ("batchId",type,quantity,"refType","refId") VALUES ($1,'RELEASE',$2,'order_item',$3)`,
      [r.batchId, r.quantity, r.orderItemId],
    );
  }
  return rel.length;
}

/** Converts ACTIVE reservations of a single fulfilment into a sale when goods leave the pharmacy. */
export async function consumeFulfilmentStock(c: Tx, fulfilmentId: string): Promise<number> {
  const used = (
    await c.query<{ batchId: string; quantity: number; orderItemId: string }>(
      `UPDATE stock_reservations r SET status='CONSUMED' FROM order_items i
      WHERE r."orderItemId"=i.id AND i."fulfilmentId"=$1 AND i."itemStatus"='ACTIVE' AND r.status='ACTIVE'
      RETURNING r."batchId", r.quantity, r."orderItemId"`,
      [fulfilmentId],
    )
  ).rows;
  for (const r of used) {
    await c.query(
      `UPDATE inventory_batches SET "quantityOnHand"="quantityOnHand"-$2, "quantityReserved"="quantityReserved"-$2 WHERE id=$1`,
      [r.batchId, r.quantity],
    );
    await c.query(
      `INSERT INTO stock_movements ("batchId",type,quantity,"refType","refId") VALUES ($1,'SALE',$2,'order_item',$3)`,
      [r.batchId, r.quantity, r.orderItemId],
    );
  }
  return used.length;
}

/** Converts reservations into a sale when goods leave the pharmacy (whole-order legacy helper). */
export async function consumeOrderStock(c: Tx, orderId: string) {
  const used = (
    await c.query<{ batchId: string; quantity: number; orderItemId: string }>(
      `UPDATE stock_reservations r SET status='CONSUMED' FROM order_items i
      WHERE r."orderItemId"=i.id AND i."orderId"=$1 AND r.status='ACTIVE' RETURNING r."batchId", r.quantity, r."orderItemId"`,
      [orderId],
    )
  ).rows;
  for (const r of used) {
    await c.query(
      `UPDATE inventory_batches SET "quantityOnHand"="quantityOnHand"-$2, "quantityReserved"="quantityReserved"-$2 WHERE id=$1`,
      [r.batchId, r.quantity],
    );
    await c.query(
      `INSERT INTO stock_movements ("batchId",type,quantity,"refType","refId") VALUES ($1,'SALE',$2,'order_item',$3)`,
      [r.batchId, r.quantity, r.orderItemId],
    );
  }
}
