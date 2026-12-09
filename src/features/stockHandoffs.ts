import { uiCall } from './serverApi';

export type StockRef = { uri: string; revision: string; locator?: string };
export type QuantityLine = { line_id: string; item: StockRef; quantity: number; unit: string };
export type HandoffDone<T> = { status: 'done'; request_id: string; result: StockRef; outputs: StockRef[]; details: T };
export type HandoffResult<T> = HandoffDone<T> | { status: 'failed'; request_id: string; code: string; retryable: boolean };
export type Delivery = {
  id: string;
  shipment: StockRef;
  place: StockRef;
  place_name: string;
  received_at: string;
  label: string;
  item_names: Record<string, string>;
  response: HandoffDone<{ applied: QuantityLine[] }>;
};

export const stockRefId = (ref: StockRef) => decodeURIComponent(ref.uri.split('/').at(-1) ?? '');
export const stockRefLink = (ref: StockRef) => `${ref.uri}${ref.locator ? '#' + encodeURIComponent(ref.locator) : ''}`;
export const stockDeliveries = (args: { receipt?: string; item?: string }) => uiCall<{ deliveries: Delivery[] }>('home_deliveries', args);
