import { useSyncExternalStore } from 'react';
import { getFileLinkResolver, subscribeFileLinks } from '../utils/fileLinkStore';

/**
 * The [[file:...]] links' resolver, live (src/utils/fileLinkStore.js): the same function until a file a link
 * names appears or goes, or Files itself is shown, hidden or changed - then a new one, which is what makes the
 * editor's chips and the preview draw the links again.
 */
export function useFileLinkResolver() {
  return useSyncExternalStore(subscribeFileLinks, getFileLinkResolver, getFileLinkResolver);
}
