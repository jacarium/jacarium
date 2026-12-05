/**
 * Icons the app draws that are not in the shared icon set.
 *
 * lucide-react 1.0 removed its brand icons, among them the two the app uses: the board glyph of every Kanban
 * entry point ("trello") and the mark beside "Source code" in Settings > About ("github"). They are kept here,
 * with the drawings lucide-react 0.577.0 shipped (ISC, https://lucide.dev), and built by lucide's own
 * createLucideIcon - so they take the same props (size, className, strokeWidth, ...) and render the same
 * <svg class="lucide lucide-trello"> as before, and the interface-scale rules for svg.lucide apply to them.
 *
 * Import them from here, not from 'lucide-react':
 *
 *   import { Trello } from '../ui/icons.js';
 */
import { createLucideIcon } from 'lucide-react';

export const Trello = createLucideIcon('trello', [
  ['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2', key: 'frame' }],
  ['rect', { width: '3', height: '9', x: '7', y: '7', key: 'left' }],
  ['rect', { width: '3', height: '5', x: '14', y: '7', key: 'right' }],
]);

export const Github = createLucideIcon('github', [
  ['path', { d: 'M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4', key: 'body' }],
  ['path', { d: 'M9 18c-4.51 2-5-2-7-2', key: 'tail' }],
]);
