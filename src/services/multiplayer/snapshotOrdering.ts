export interface VersionedGameSnapshot {
  id: string;
  version: number;
  updated_at: string;
}

/** Prevent an older RPC response from overwriting a newer Realtime snapshot. */
export function shouldApplyGameSnapshot(
  current: VersionedGameSnapshot | null,
  incoming: VersionedGameSnapshot,
): boolean {
  if (!current || current.id !== incoming.id) return true;
  if (!Number.isSafeInteger(current.version) || current.version < 0 ||
      !Number.isSafeInteger(incoming.version) || incoming.version < 0) return false;
  if (incoming.version > current.version) return true;
  if (incoming.version < current.version) return false;

  const currentUpdatedAt = Date.parse(current.updated_at);
  const incomingUpdatedAt = Date.parse(incoming.updated_at);
  return Number.isFinite(currentUpdatedAt) &&
    Number.isFinite(incomingUpdatedAt) &&
    incomingUpdatedAt > currentUpdatedAt;
}
