import { uiCall } from './serverApi';

export type StockRef = { uri: string; revision: string; locator?: string };
export type QuantityLine = { line_id: string; item: StockRef; quantity: number; unit: string };
export type HandoffDone<T> = { status: 'done'; request_id: string; result: StockRef; outputs: StockRef[]; details: T };
export type HandoffResult<T> = HandoffDone<T> | { status: 'failed'; request_id: string; code: string; retryable: boolean }
  | { status: 'pending'; request_id: string };
export type RestockOrderLink = {
  id: string;
  label: string;
  ref: StockRef;
  reservation?: { id: string; label: string; ref: StockRef;
    destination?: { room_id: string; container_id: string | null; label: string } };
};
export type ReceiptTransport = { uri: string; title: string; tracking_number?: string | null };
export type Delivery = {
  id: string;
  ref: StockRef;
  line_refs: StockRef[];
  shipment: StockRef;
  restock_order?: RestockOrderLink | null;
  purchase_context?: { project: StockRef; scope: { sphere: string; project?: string; world?: string }; flow_id: string } | null;
  place: StockRef;
  place_name: string;
  received_at: string;
  label: string;
  display_label?: string;
  item_names: Record<string, string>;
  adjustments: Record<string, number>;
  response: HandoffDone<{ applied: QuantityLine[] }>;
};

export function formatReceiptTime(date: string, language: 'es' | 'en') {
  return new Date(date).toLocaleString(language === 'en' ? 'en-GB' : 'es-ES', { dateStyle: 'short', timeStyle: 'short' });
}

export function receiptLineIndex(value?: string): number | undefined {
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined;
}

export const stockRefId = (ref: StockRef) => decodeURIComponent(ref.uri.split('/').at(-1) ?? '');
export const stockRefLink = (ref: StockRef) => `${ref.uri}${ref.locator ? '#' + encodeURIComponent(ref.locator) : ''}`;
export type PurchaseResult = { matched_minor: number; remaining_minor: number };
export type PurchaseReceipt = { currency: string; response: HandoffDone<PurchaseResult>;
  applied_minor?: number; payments?: { item: StockRef; paid_minor: number }[] };
export function receiptLinePayments(receipt: string, reconciliations: PurchaseReceipt[]) {
  const amounts = new Map<number, Map<string, number>>();
  const prefix = `delivery:${receipt}:line:`;
  for (const { currency, payments } of reconciliations) {
    for (const { item, paid_minor } of payments ?? []) {
      if (!item.locator?.startsWith(prefix)) continue;
      const index = receiptLineIndex(item.locator.slice(prefix.length));
      if (index === undefined) continue;
      const totals = amounts.get(index) ?? new Map<string, number>();
      totals.set(currency, (totals.get(currency) ?? 0) + paid_minor);
      amounts.set(index, totals);
    }
  }
  return amounts;
}
export const purchaseReceipts = (item?: string, receipt?: string) =>
  uiCall<{ reconciliations: PurchaseReceipt[] }>('home_purchase_reconciliations', { item, receipt });

export const stockDeliveries = (args: { receipt?: string; item?: string; location?: string; q?: string; offset?: number; limit?: number }) =>
  uiCall<{ deliveries: Delivery[]; total: number; has_more: boolean }>('home_deliveries', args);
