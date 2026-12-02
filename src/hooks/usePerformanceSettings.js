import { useSyncExternalStore } from 'react';
import { performanceSettings, subscribePerformance } from '../utils/performanceSettings';

/**
 * Settings > Performance, as a component reads them: the settings in use (src/utils/performanceSettings.js), and
 * a re-render when they change - here or in another window. The object is the same until they do, so it can
 * stand in a dependency list: what was computed with the old numbers is computed again.
 */
export function usePerformanceSettings() {
  return useSyncExternalStore(subscribePerformance, performanceSettings, performanceSettings);
}
