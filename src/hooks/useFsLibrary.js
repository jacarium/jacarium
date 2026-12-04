import { useSyncExternalStore } from 'react';
import { getFsState, subscribeFsState } from '../storage/fsLibrary';

/**
 * The File System library's state, live: { root, name, visible, watch, missing } (src/storage/fsLibrary.js).
 * In a browser - no desktop bridge - it stays the empty state: no folder, nothing shown.
 */
export function useFsLibrary() {
  return useSyncExternalStore(subscribeFsState, getFsState, getFsState);
}
