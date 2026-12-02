/**
 * jsdom entry for tests/preview-virtual.test.mjs: the renderer (its lazy blocks) and the virtual preview
 * (src/utils/previewVirtual.js). Bundled by tests/helpers/jsdom-documents-env.mjs.
 */
import { processInteractiveMarkdown, createPreviewRenderer } from '@worktree/src/utils/interactiveMarkdown.js';
import { updateVirtualPreview, fillVirtualLine, fillAllVirtualPages, virtualPreviewStats, dropVirtualPreview, isVirtualPreview, PAGE_BLOCKS, VIRTUAL_MIN_BLOCKS, MAX_SCROLL_PX } from '@worktree/src/utils/previewVirtual.js';
import { previewOffsetForLine, previewLineAtOffset } from '@worktree/src/utils/previewPlace.js';
import { plainTextOf, htmlOfBlocks, virtualSelectionParts, buildCopy, buildCopySliced, copyVirtualSelection, selectWholePreview } from '@worktree/src/utils/previewCopy.js';
import { lineOfOffset, offsetOfLine } from '@worktree/src/utils/previewFind.js';

export { processInteractiveMarkdown, createPreviewRenderer, updateVirtualPreview, fillVirtualLine, fillAllVirtualPages, virtualPreviewStats, dropVirtualPreview, isVirtualPreview, PAGE_BLOCKS, VIRTUAL_MIN_BLOCKS, MAX_SCROLL_PX, previewOffsetForLine, previewLineAtOffset, plainTextOf, htmlOfBlocks, virtualSelectionParts, buildCopy, buildCopySliced, copyVirtualSelection, selectWholePreview, lineOfOffset, offsetOfLine };
