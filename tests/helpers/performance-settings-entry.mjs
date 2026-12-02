/**
 * jsdom entry for tests/performance-settings.test.mjs: the settings module and the modules it tunes.
 * Bundled by tests/helpers/jsdom-documents-env.mjs.
 */
export * as settings from '@worktree/src/utils/performanceSettings.js';
export * as side from '@worktree/src/utils/sidePreview.js';
export * as chunks from '@worktree/src/utils/previewChunks.js';
export * as virtual from '@worktree/src/utils/previewVirtual.js';
export * as markdown from '@worktree/src/utils/interactiveMarkdown.js';
export { MERMAID_EDIT_DELAY } from '@worktree/src/utils/mermaidDiagrams.js';
import { MERMAID_EDIT_DELAY } from '@worktree/src/utils/mermaidDiagrams.js';
import { SECTION_PATH_LARGE_CHARS, SECTION_PATH_LARGE_DELAY } from '@worktree/src/components/features/documents/codemirror/sectionPath.js';

export const mermaid = { MERMAID_EDIT_DELAY };
export const sectionPath = { SECTION_PATH_LARGE_CHARS, SECTION_PATH_LARGE_DELAY };
