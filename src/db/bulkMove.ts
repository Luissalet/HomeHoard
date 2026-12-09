import type { DataSource, ID } from './types';

export async function moveSelectedItems(
  data: Pick<DataSource, 'getItem' | 'updateItem'>,
  ids: readonly ID[],
  roomId: ID,
  containerId: ID | null,
) {
  const moved: ID[] = [];
  const failed: ID[] = [];
  for (const id of new Set(ids)) {
    try {
      if (!(await data.getItem(id))) {
        failed.push(id);
        continue;
      }
      await data.updateItem(id, { room_id: roomId, container_id: containerId });
      moved.push(id);
    } catch {
      failed.push(id);
    }
  }
  return { moved, failed };
}
