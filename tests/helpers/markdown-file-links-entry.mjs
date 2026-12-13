/**
 * jsdom entry for tests/markdown-file-links.test.mjs: the REAL markdown
 * pipeline (src/utils/interactiveMarkdown.js - marked + the renderer +
 * DOMPurify) with the file-link resolver (src/utils/fileLinks.js) riding on
 * the document-link resolver (src/utils/docLinks.js), the PDF export's link
 * flattening, the slash commands, and the live store over a stand-in bridge
 * (src/utils/fileLinkStore.js, src/storage/fsLibrary.js). Bundled with esbuild
 * by tests/helpers/jsdom-documents-env.mjs; `@worktree/` resolves to the repo.
 */
export { processInteractiveMarkdown } from '@worktree/src/utils/interactiveMarkdown.js';
export { createDocLinkResolver } from '@worktree/src/utils/docLinks.js';
export * from '@worktree/src/utils/fileLinks.js';
export { flattenDocLinksForPdf } from '@worktree/src/utils/pdfExportNative.js';
export { BLOCK_COMMANDS, BUILTIN_COMMANDS, matchesSlashQuery, isInsideCode, slashQueryAt } from '@worktree/src/utils/slashCommands.js';
export { getFileLinkResolver, subscribeFileLinks, recheckFileLinks, noteFileLinkMissing, fileLinksUnavailableReason, resetFileLinkStoreForTests, FILES_NOT_SHOWN } from '@worktree/src/utils/fileLinkStore.js';
export { findFsFiles, fsPathsExist, refreshFsState, resetFsLibraryForTests, deleteFsDocument } from '@worktree/src/storage/fsLibrary.js';
export { LIBRARIES, supports } from '@worktree/src/storage/library.js';
