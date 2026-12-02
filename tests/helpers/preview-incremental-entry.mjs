/**
 * jsdom entry for tests/preview-incremental.test.mjs: the whole-document renderer and the block-by-block one
 * (src/utils/interactiveMarkdown.js), and the continuous line <-> offset mapping (src/utils/previewPlace.js).
 * Bundled by tests/helpers/jsdom-documents-env.mjs.
 */
import { processInteractiveMarkdown, createPreviewRenderer, rawHtmlIsSelfContained } from '@worktree/src/utils/interactiveMarkdown.js';
import { previewOffsetForLine, previewLineAtOffset } from '@worktree/src/utils/previewPlace.js';
import { patchPreviewBlocks } from '@worktree/src/utils/previewPatch.js';

export { processInteractiveMarkdown, createPreviewRenderer, rawHtmlIsSelfContained, previewOffsetForLine, previewLineAtOffset, patchPreviewBlocks };
