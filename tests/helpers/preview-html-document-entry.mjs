/**
 * jsdom entry for tests/preview-html-document.test.mjs: the renderer, the block index and the export's slices
 * (src/utils/interactiveMarkdown.js). Bundled by tests/helpers/jsdom-documents-env.mjs.
 */
import { processInteractiveMarkdown, createPreviewRenderer, rawHtmlIsSelfContained, buildBlockIndex, verifyBlockIndex, setBlockIndexSource, renderDocumentInSlices } from '@worktree/src/utils/interactiveMarkdown.js';

export { processInteractiveMarkdown, createPreviewRenderer, rawHtmlIsSelfContained, buildBlockIndex, verifyBlockIndex, setBlockIndexSource, renderDocumentInSlices };
