import type { PackingKit } from '../db/types';
import type { StockRef } from './stockHandoffs';
import { flushLocal, refreshFromServer, uiCall } from './serverApi';

export interface KitSummary { id: string; name: string; items: number; updated_at: number }
export interface KitPage {kits: KitSummary[]; total: number; all_total: number; q: string; offset: number; limit: number; has_more: boolean}
export interface CheckedKit {id: string; name: string; updated_at: number}
export interface PackingRow {
  item_id: string;
  name: string | null;
  requested: number;
  available: number | null;
  to_pack: number | null;
  missing: number | null;
  location: string | null;
  status: 'available' | 'shortage' | 'not_found' | 'unknown_quantity';
  kits?: {id: string; name: string; quantity: number}[];
}
export interface PackingCheck {
  inventory_version: number;
  ready: boolean;
  totals_complete: boolean;
  requested_total: number;
  to_pack_total: number | null;
  missing_total: number | null;
  items: PackingRow[];
  kits?: CheckedKit[];
}

export const listKits = (q = '', offset = 0, limit = 50) => uiCall<KitPage>('home_kits', {action: 'list', q, offset, limit});
export const getKit = (id: string) => uiCall<{kit: PackingKit}>('home_kits', {action: 'get', kit: id, exact: true}, 5000);
export async function saveKit(name: string, notes: string, requests: PackingKit['requests'], id?: string) {
  await flushLocal();
  const result = await uiCall<{kit: PackingKit; status: string}>('home_kits', {action: 'save', name, notes, requests, ...(id ? {kit: id} : {})});
  await refreshFromServer();
  return result;
}
export async function deleteKit(id: string) {
  await uiCall('home_kits', {action: 'delete', kit: id, confirm: true});
  await refreshFromServer();
}
export async function checkPacking(requests: PackingKit['requests']) {
  await flushLocal();
  return uiCall<PackingCheck>('home_check_list', {requests});
}
export async function checkKits(kits: string[]) {
  await flushLocal();
  return uiCall<PackingCheck>('home_check_list', {kits});
}

export type ReservationAllocation = { item: StockRef; name: string; quantity: number; location?: string };
export interface StockReservation {
  picks?: Record<string, Record<string, ReservationAllocation>>;
  plan: StockRef;
  place: StockRef;
  place_name: string;
  whole_home?: boolean;
  consumptions?: { used_at: number; lines: (ReservationAllocation & { unit: string })[] }[];
  lines: {line_id: string; name: string; unit: string; reserved: number; missing: number;
    allocations: ReservationAllocation[]}[];
}

export interface PackingProgress {
  reservation?: StockReservation;
  id: string;
  name: string;
  collected: Record<string, number>;
  availability: Record<string, number | null>;
  deleted_at?: number | null;
}

export interface SavedCollection { progress: PackingProgress | null; check: PackingCheck | null }

export const reservationStatus = (collection: string) =>
  uiCall<{ status: 'active' | 'finished' | 'missing'; progress: PackingProgress | null; finished_at?: number | null }>(
    'home_reservation_status', { collection });

export const reservationHistory = (limit: number) => uiCall<{ history: { id: string; name: string; finished_at: number }[]; has_more: boolean }>(
  'home_reservation_status', { limit });

export const recordReservationPick = (collection: string, line_index: number, item: string, quantity: number) =>
  uiCall<{ progress: PackingProgress }>('home_pick_reservation', { collection, line_index, item, quantity });

export const pickReservedStock = (collection: string, room?: string) =>
  uiCall<{ progress: PackingProgress }>('home_pick_reserved_stock', { collection, ...(room ? { room } : {}) });

export async function consumeReservation(collection: string, request_id: string) {
  await flushLocal();
  return uiCall<{ status: 'done'; progress: PackingProgress } |
    { status: 'failed'; code: string; issues?: { name: string; unit: string; required: number; available: number | null }[] }>(
    'home_consume_reservation', { collection, request_id });
}

export async function refreshPackingReservation(collection: string, reopen = false, place?: StockRef, wholeHome?: boolean) {
  await flushLocal();
  return uiCall<{ progress: PackingProgress }>(reopen ? 'home_reopen_reservation' : 'home_refresh_reservation', {
    collection, ...(place ? { place } : {}), ...(wholeHome !== undefined ? { whole_home: wholeHome } : {}),
  });
}

export const packingProgress = (args: Record<string, unknown> = {}) => uiCall<SavedCollection>('home_packing_progress', args);

export interface PackingCollection {
  id: string;
  name: string;
  uri: string;
}

export const listPackingProgress = () => uiCall<{ collections: PackingCollection[] }>('home_packing_progress', { action: 'list' });
