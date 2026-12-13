/**
 * The Documents page's storage: two libraries, open side by side.
 *
 *   db  Local Database - IndexedDB (src/utils/documents.js), as before:
 *       categories, locks, sharing, home-server sync, attachments, AI index.
 *   fs  File System    - Markdown files in a folder (src/storage/fsLibrary.js,
 *       the desktop app, or a self-hosted server with Files on): folders instead of categories, the file name is
 *       the document's name, nothing is synchronised by Jacarium.
 *
 * They are SEPARATE libraries: nothing here copies, merges or moves a
 * document from one into the other.
 *
 * Every document knows its library by its id - a number (or any id that is
 * not an `fs:` path) is a Local Database record, `fs:<relative path>` is a
 * file - so the page keeps calling getDocument(id), updateDocument(id, ...),
 * deleteDocument(id) ... and this module sends each call to the library the
 * id belongs to. For a Local Database id that is the very function of
 * src/utils/documents.js, with the very same arguments and result: the
 * database path does not change.
 */
import * as db from '../utils/documents';
import {
  isFsId, getFsDocument, updateFsDocument, createFsDocument, deleteFsDocument, getFsDocumentsWithContent, isFsLibraryOpen,
} from './fsLibrary.js';

export const LIBRARY_DB = 'db';
export const LIBRARY_FS = 'fs';

/**
 * What each library is called and can do. A feature that needs the database (a record id, the sync engine,
 * the media table, the search index) is off for files, and the UI says why with `fsOnlyReason(feature)`.
 */
export const LIBRARIES = Object.freeze({
  [LIBRARY_DB]: Object.freeze({
    id: LIBRARY_DB, label: 'Documents', name: 'Local Database', section: 'Documents', groupNoun: 'Category',
    features: Object.freeze({ sync: true, sharing: true, lock: true, mediaLibrary: true, aiContext: true, docLinks: true, tasks: true, export: true, syncedTabs: true }),
  }),
  [LIBRARY_FS]: Object.freeze({
    id: LIBRARY_FS, label: 'Files', name: 'File System', section: 'Files', groupNoun: 'Folder',
    // (docLinks: a Markdown file can LINK to a Local Database document, [[doc:...]], and to another file,
    // [[file:...]] - the link is text in the file; what a link points at is looked up on this device)
    features: Object.freeze({ sync: false, sharing: false, lock: false, mediaLibrary: false, aiContext: false, docLinks: true, tasks: false, export: false, syncedTabs: false }),
  }),
});

/** Why a Local Database feature is not offered for a file (one wording everywhere). */
export const FS_NOT_SYNCED = 'Files in a folder are not synchronised by Jacarium. Use Git, iCloud or another tool on the folder.';
const FS_REASONS = {
  sync: FS_NOT_SYNCED,
  sharing: 'Sharing and live collaboration are Local Database features. This file lives in your folder.',
  lock: 'Locking is a Local Database feature.',
  mediaLibrary: 'The Media Library belongs to the Local Database. In a file, link images by path or URL.',
  aiContext: 'AI context and the search index read Local Database documents.',
  tasks: 'Tasks are linked to Local Database documents.',
  export: 'Export is for Local Database documents. A file is already a file: use Reveal.',
};
export const fsOnlyReason = (feature) => FS_REASONS[feature] || 'This is a Local Database feature.';

/** 'fs' for a file's id (or a document / tab carrying one), else 'db'. */
export function libraryOf(idOrDocument) {
  const id = idOrDocument && typeof idOrDocument === 'object' ? idOrDocument.id : idOrDocument;
  return isFsId(id) ? LIBRARY_FS : LIBRARY_DB;
}
export const isFileDocument = (idOrDocument) => libraryOf(idOrDocument) === LIBRARY_FS;
/** Can this document use the feature (see LIBRARIES[...].features)? */
export const supports = (idOrDocument, feature) => !!LIBRARIES[libraryOf(idOrDocument)].features[feature];

// --- the calls the page makes, each sent to the id's library ------------------
export function getDocument(id) {
  return isFsId(id) ? getFsDocument(id) : db.getDocument(id);
}

/**
 * Local Database: db.updateDocument(id, updates), unchanged.
 * A file: content is saved, a new title renames, a new category moves; resolves to { id, moved } (the id
 * changes with the path). Throws FsConflictError when the file changed on disk (see fsLibrary.js).
 */
export function updateDocument(id, updates, options) {
  return isFsId(id) ? updateFsDocument(id, updates, options) : db.updateDocument(id, updates);
}

/** A new document; `document.library === 'fs'` creates a file in folder `document.category`. */
export function createDocument(document, options) {
  if (document && document.library === LIBRARY_FS) return createFsDocument(document);
  return options === undefined ? db.createDocument(document) : db.createDocument(document, options);
}

/** Local Database: the record is deleted. A file: it goes to the OS trash. */
export function deleteDocument(id) {
  return isFsId(id) ? deleteFsDocument(id) : db.deleteDocument(id);
}

export function toggleDocumentLock(id, locked) {
  if (isFsId(id)) return Promise.resolve(null);   // no lock for files (LIBRARIES.fs.features.lock)
  return db.toggleDocumentLock(id, locked);
}

/** Move to another category (Local Database) or folder (a file: resolves to { id, moved }). */
export function updateDocumentCategory(id, category) {
  return isFsId(id) ? updateFsDocument(id, { category }) : db.updateDocumentCategory(id, category);
}

/**
 * Every document WITH its text, of both libraries (Find in Files): the Local Database's first, then the
 * folder's files when FILES is showing. Each carries `library`.
 */
export async function getAllDocumentsWithContent() {
  const local = (await db.getDocuments()).map((d) => ({ ...d, library: LIBRARY_DB }));
  if (!isFsLibraryOpen()) return local;
  try {
    const files = await getFsDocumentsWithContent();
    return [...local, ...files.documents];
  } catch {
    return local;
  }
}
