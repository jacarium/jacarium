import { useState, useEffect, useMemo, useRef, useSyncExternalStore, lazy, Suspense } from 'react';
import ContentShell from './common/ContentShell';
import { useShortcut, useShortcutLabel } from '../shortcuts/useShortcut';
import { formatShortcut } from '../utils/shortcuts';
import { usePopupPosition } from '../hooks/usePopupPosition.js';
import { useLocalStorage } from '../hooks/useLocalStorage';
import useSyncedOpenTabs from '../hooks/useSyncedOpenTabs';
import { db as database } from '../db/database';
import { BUILTIN_COMMANDS } from '../utils/slashCommands';
import ResizableSidebar from './ResizableSidebar';
import { useMobile } from '../contexts/MobileContext';
import VerticalResizableDivider from './VerticalResizableDivider';
import TemplateSidebar from './features/documents/TemplateSidebar';
import DocumentSidebar from './features/documents/DocumentSidebar';
import DocumentEditor from './features/documents/DocumentEditor';
import ImageViewer from './features/documents/ImageViewer';
import SheetCsvImportModal from './features/sheets/SheetCsvImportModal';
import { SHEET_KIND, emptySheet, emptySheetText, isSheetDocument, serializeSheet, sheetFileName, sheetRowsOfText } from '../utils/sheets/model.js';
import { pendingSheets } from '../utils/sheets/large.js';
import { csvToSheet } from '../utils/sheets/csvImport.js';
import { readableContent } from '../utils/sheets/text.js';
import AudioPlayer from './features/documents/AudioPlayer';
import { isViewerKind } from '../utils/fileKinds';
import { audioState, audioTabsVersion, hasAudio, playingAudioTabs, rekeyAudio, subscribeAllAudio, toggleAudio, toggleAudioMuted } from '../utils/audioTabs';
import TabBar from './features/documents/TabBar';
import SidePreviewPane from './features/documents/SidePreviewPane';
import { useSplitPanesAvailable } from '../hooks/useSplitPanes';
import { ContextMenuItem, ContextMenuLabel } from './common/menus/ContextMenu';
import {
  SIDE_PREVIEWS_KEY, activeSidePreview, closeSidePreview, emptySidePreviews, isPreviewTabId, normalizeSidePreviews,
  openSidePreview, otherPane, previewTabId, pruneSidePreviews, showPaneEditor,
} from '../utils/sidePreview';
import ReadingAidsSurface, { useZenMode } from './common/ReadingAidsSurface';
import FindInFilesWindow from './features/documents/FindInFilesWindow';
import DocumentTemplateModal from './features/documents/DocumentTemplateModal';
import { requestEditorJumpToLine } from '../utils/openDocument';
import { isSyncStarted, pullNow } from '../sync/syncEngine';
import ConfirmationModal from './common/ConfirmationModal';
import IconPickerModal from './modals/IconPickerModal';
import { FileText, Copy, Edit, Trash2, Lock, Unlock } from 'lucide-react';
import { getDocumentsMetadata, getCategories, renameCategory, takeUpdateFailure } from '../utils/documents';
// The page's two libraries, open side by side (src/storage/library.js): Documents - the local database, exactly the
// functions of ../utils/documents for a database id - and Files, Markdown files in a folder (the desktop app).
// Each call goes to the library its document id belongs to.
import {
  getDocument as getStoredDocument,
  createDocument,
  updateDocument,
  deleteDocument,
  toggleDocumentLock,
  updateDocumentCategory,
  getAllDocumentsWithContent,
  isFileDocument,
  libraryOf,
  supports,
  LIBRARY_FS,
} from '../storage/library';
import {
  isFsId, fsIdOf, fsPathOf, fsPathsExist, nameOf, folderOf, isFsLibraryAvailable, isFsLibraryRemote, isFsStateLoaded, refreshFsState, listFsLibrary, closeFsLibrary, openFsLibrary,
  revealInFileManager, openSystemTrash, onFsChanged, diskVersionOf, fsDocumentOf, listFsFolders, countFsPaths, fsUsage, knownVersionOf, wasOwnChange, isMarkdownPath,
  createFsFolder, renameFsFolder, moveFsFolder, deleteFsFolder, deleteFsDocument, duplicateFsFile, FsConflictError, fsKindOf,
} from '../storage/fsLibrary';
import { isSafeFilePath } from '../utils/fileLinks';
import { fileLinksUnavailableReason, noteFileLinkMissing } from '../utils/fileLinkStore';
import { useFsLibrary } from '../hooks/useFsLibrary';
import { useSelectionKeys } from '../hooks/useMultiSelect';
import { middleEllipsis } from '../utils/middleEllipsis';
import {
  dirtyBufferIds, dropBuffer, fileBuffersVersion, forgetEditorState, forgetFile, getBuffer, hasBuffer, keepOnlyFiles, markBufferConflict,
  rekeyFileBuffers, saveBuffer, setSaveAllHandler, stashBuffer, subscribeFileBuffers,
} from '../utils/fileBuffers';
import { countLines, effectiveRule, statusNote, useFilesAutoSave } from '../utils/filesAutoSave';
import UnsavedFilesDialog from './features/documents/storage/UnsavedFilesDialog';
import FilesSidebar from './features/documents/storage/FilesSidebar';
import { filterListing, getFilesHidden, isPathListed, useFilesHidden } from '../utils/filesHidden';
import FolderDialog from './features/documents/storage/FolderDialog';
import DocumentStatusItems from './features/documents/storage/StatusBar';
import RunPanelLayout from './features/run/RunPanelLayout';
import { RunFileMenuItem, RunStatusItems } from './features/run/RunControls';
import { setRunSaver } from '../utils/runPanel';
import { outsideChangeMessage, revealLabel } from './features/documents/storage/storageText';
import { fileExtension } from '../utils/fileTypeIcons';
import {
  getDocumentCategories,
  updateDocumentCategory as updateCategoryIcon,
  createDocumentCategory,
  DUPLICATE_CATEGORY,
} from '../utils/documentCategories';
import {
  getDocumentTemplates,
  createDocumentTemplate,
  updateDocumentTemplate,
  deleteDocumentTemplate,
  getTemplateCategories,
} from '../utils/documentTemplates';
import { uploadDocumentToCentral } from '../utils/cloudCentralSync';
import { onConnectionStatusChange } from '../utils/cloudWebSocket';
import { isDocumentOwner, getMachineId } from '../utils/cloudDocuments';
import { useNotifications } from '../contexts/NotificationContext';
import { getEngineTemplates } from '../utils/engineTemplates';
import EngineInputModal from './features/search/EngineInputModal';
import { EmptyState, Button } from './ui';
import { MenuItemIcon } from './common/menus/MenuItemIcon';

// --- Files (the File System library) in the page -------------------------------------------------------------
const PdfViewer = lazy(() => import('./features/documents/PdfViewer'));
// (the Sheet editor is its own chunk: loaded when the first sheet is opened)
const SheetEditor = lazy(() => import('./features/sheets/SheetEditor'));
const NO_FILES = Object.freeze({ documents: [], folders: [], loadedFolders: [], totalBytes: 0, error: null, loaded: false });
/** The folders the Files tree has open (the sidebar's own, per device): what a refresh lists besides the library folder. */
const storedExpandedFolders = () => { try { const v = JSON.parse(localStorage.getItem('expandedFileFolders') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
/** A folder as Find in Files names it, next to the Documents categories: 'Files' (the folder itself), 'Files/Runbooks'. */
const FILES_SCOPE = 'Files';
const filesScopeOf = (folder) => (folder ? `${FILES_SCOPE}/${folder}` : FILES_SCOPE);
/** Find in Files' documents: the Documents with their categories, then the files under their 'Files/...' scopes. */
async function loadSearchDocuments() {
  const all = await getAllDocumentsWithContent();
  // (hidden files - dot names - are searched only while the Files menu's "Show hidden files" is on)
  const hidden = getFilesHidden();
  // (a sheet is searched as its tabs' tables - what its cells show - not as its JSON)
  const readable = (d) => (isSheetDocument(d) ? { ...d, content: readableContent(d) } : d);
  return all.filter((d) => d.library !== LIBRARY_FS || isPathListed(d.path, hidden)).map((d) => readable(d.library === LIBRARY_FS ? { ...d, category: filesScopeOf(d.category) } : d));
}

/**
 * DocumentsPage - Refactored version using Phase 1-3 components
 *
 * Reduced from 7,349 lines to ~400 lines (95% reduction!)
 *
 * Uses:
 * - Phase 1 hooks: useLocalStorage, useSessionPersistence
 * - Phase 2 components: Modals (in child components)
 * - Phase 3 components: TemplateSidebar, DocumentSidebar, DocumentEditor
 */
export default function DocumentsPage({
  selectedDocumentId,
  onDocumentOpened,
  createNewDocument: externalCreateNew,
  onDocumentCreated,
}) {
  const { addNotification } = useNotifications();
  // The phone layout: the document list is a drawer, the tabs a header
  const { isMobile } = useMobile();
  // zen mode (Settings > Accessibility, on every page - JQLBuilder owns the Esc and the shortcut): here the sidebar
  // steps aside and the document is centred; the tab bar stays, as on every page (src/index.css html.zen-mode)
  const zen = useZenMode();

  // State - drastically reduced from 40+ useState
  const [documents, setDocuments] = useState([]);
  const [categories, setCategories] = useState([]);
  const [documentTemplates, setDocumentTemplates] = useState([]);
  // the editor's "/" popup: the built-in commands (callouts, Quick Workflow / AI / Task) first, then the templates
  const slashTemplates = useMemo(() => [...BUILTIN_COMMANDS, ...documentTemplates], [documentTemplates]);
  // in a file of the File System library: without the command that needs the Documents database (a task is linked to
  // a database document). A link - to a document, [[doc:...]], or to a file, [[file:...]] - is text like any other
  // Markdown: /link and /file are offered in a file as they are in a document.
  const fileSlashTemplates = useMemo(() => slashTemplates.filter((t) => t.action !== 'task'), [slashTemplates]);
  const [templateCategories, setTemplateCategories] = useState([]);
  const [currentDocument, setCurrentDocument] = useState(null);
  const [centralServerStatus, setCentralServerStatus] = useState(null); // null, 'checking', 'online', 'offline'
  const [currentMachineId, setCurrentMachineId] = useState(null);
  const [isOnline, setIsOnline] = useState(true);

  // Engine templates for "Search In" feature
  const [engineTemplates, setEngineTemplates] = useState([]);
  const [showEngineInputModal, setShowEngineInputModal] = useState(false);
  const [currentEngineTemplate, setCurrentEngineTemplate] = useState(null);
  const [prefilledSearchText, setPrefilledSearchText] = useState('');

  // Debug: Log whenever currentDocument changes
  useEffect(() => {
    console.log('[DocumentsPage] currentDocument changed:', currentDocument?.id, currentDocument?.title);
  }, [currentDocument]);

  // Document selection mode
  const [documentSelectionMode, setDocumentSelectionMode] = useState(false);
  const [selectedDocuments, setSelectedDocuments] = useState([]);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState('General');
  const [loading, setLoading] = useState(false);

  // Tab context menu state
  const [showTabContextMenu, setShowTabContextMenu] = useState(false);
  const [tabContextMenuPosition, setTabContextMenuPosition] = useState({ x: 0, y: 0 });
  const [tabContextMenuTarget, setTabContextMenuTarget] = useState(null);
  const [tabContextMenuPane, setTabContextMenuPane] = useState(null); // 'left' or 'right'
  const tabContextMenuRef = useRef(null);

  // Template modal state
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState(null);

  // Template sidebar state
  const [expandedTemplateCategories, setExpandedTemplateCategories] = useLocalStorage('expandedTemplateCategories', []);
  const [templateSelectionMode, setTemplateSelectionMode] = useState(false);
  const [selectedTemplates, setSelectedTemplates] = useState([]);
  // Files: several rows selected ('file:<path>' / 'folder:<path>'). ONE section selects at a time: starting in
  // one ends it in the others (endSelections).
  const [fileSelectionMode, setFileSelectionMode] = useState(false);
  const [selectedFileKeys, setSelectedFileKeys] = useState([]);
  const expandedFoldersRef = useRef(storedExpandedFolders());
  const refreshSeqRef = useRef(0);
  const [filesTick, setFilesTick] = useState(0);   // every refresh of the Files tree (Find in Files reloads its text by it)
  const [templateSidebarCollapsed, setTemplateSidebarCollapsed] = useLocalStorage('templateSidebarCollapsed', false);

  // Template context menu state
  const [templateContextMenu, setTemplateContextMenu] = useState({
    visible: false,
    x: 0,
    y: 0,
    type: null,
    template: null,
    category: null
  });
  const templateContextMenuRef = useRef(null);

  // Template delete modal state
  const [showTemplateDeleteModal, setShowTemplateDeleteModal] = useState(false);
  const [templateToDelete, setTemplateToDelete] = useState(null);
  const [showBulkTemplateDeleteModal, setShowBulkTemplateDeleteModal] = useState(false);

  // Document delete modal state
  const [showBulkDocumentDeleteModal, setShowBulkDocumentDeleteModal] = useState(false);
  const [bulkDeleteConfirmText, setBulkDeleteConfirmText] = useState('');
  const [documentSortBy, setDocumentSortBy] = useLocalStorage('documentSortBy', 'date');

  // Icon picker modal state
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [editingCategoryForIcon, setEditingCategoryForIcon] = useState(null);
  const [editingCategoryName, setEditingCategoryName] = useState(null); // Store category name separately
  const [documentCategoryData, setDocumentCategoryData] = useState([]);

  // Tabs - persist across app restarts
  const [openTabs, setOpenTabs] = useLocalStorage('documentOpenTabs', []);
  // the left pane's tabs follow the account's devices (the right pane stays here)
  useSyncedOpenTabs({
    page: 'documents', tabs: openTabs, setTabs: setOpenTabs,
    // a file's tab is this device's: files are not synchronised by Jacarium, so their tabs are not either
    itemOf: async (tab) => (isFsId(tab.id) ? null : (await database.documents.get(tab.id))?.stableId || null),
    titleOf: (tab) => tab.title || 'Untitled',
    resolve: async (item) => {
      const doc = await database.documents.where('stableId').equals(item).first();
      if (!doc) return null;
      // the page's list must know it before the tab appears: the restore
      // effect below drops tabs of documents the list does not have
      if (!documentsRef.current.some((d) => d.id === doc.id)) await loadDocuments();
      return { id: doc.id, title: doc.title, category: doc.category || 'General', inCloud: doc.inCloud };
    },
    onClose: (tab) => handleTabClose(tab.id),
    onOpen: (tab) => handleSelectDocument({ id: tab.id }),
    active: currentDocument?.id ?? null,
    itemCollection: 'documents',
  });
  const documentsRef = useRef([]);
  useEffect(() => { documentsRef.current = documents; }, [documents]);

  // --- Files: the File System library, next to Documents ---------------------------------------------------------
  // `documents` above stays what it always was - the local database's list. The folder's files are their own
  // list (`files`), read through the main process; a tab, a pane or a handler tells the two apart by the id.
  const fs = useFsLibrary();
  const fsAvailable = isFsLibraryAvailable();
  const fsStateLoaded = isFsStateLoaded();
  const [files, setFiles] = useState(NO_FILES);
  const filesRef = useRef(NO_FILES);
  const fsRef = useRef(fs);
  useEffect(() => { fsRef.current = fs; }, [fs]);
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  // files changed on disk by another app since they were last opened here (the tree's "M")
  const [modifiedFiles, setModifiedFiles] = useState(() => new Set());
  // an open file that changed (or went) on disk while the editor holds unsaved text: { [id]: { deleted } }.
  // Nothing is written or reloaded until the user chooses (Keep mine / Reload theirs).
  // files whose tab is kept although the file is not there any more (its folder went to the trash from here, or
  // it was removed by another app): shown as unavailable in the tab strip, never dropped silently
  const [unavailableFiles, setUnavailableFiles] = useState(() => new Set());
  const unavailableFilesRef = useRef(unavailableFiles);
  useEffect(() => { unavailableFilesRef.current = unavailableFiles; }, [unavailableFiles]);
  const markUnavailable = (ids) => { const next = new Set(unavailableFilesRef.current); for (const id of ids) next.add(id); unavailableFilesRef.current = next; setUnavailableFiles(next); };
  const [fileConflicts, setFileConflicts] = useState({});
  const fileConflictsRef = useRef({});
  useEffect(() => { fileConflictsRef.current = fileConflicts; }, [fileConflicts]);
  // a file's own conventions, for the status bar: { [id]: { eol, bom } }
  const [fileInfo, setFileInfo] = useState({});
  const [fileSaving, setFileSaving] = useState(false);   // a file's save has been on its way for a moment
  // Files: when a file is saved is a setting (Settings > Editor > Files: Auto save; src/utils/filesAutoSave.js),
  // and its size may make it less frequent. Documents are saved as ever.
  const filesAutoSave = useFilesAutoSave();
  const [dirtyFiles, setDirtyFiles] = useState(() => new Set());   // files whose pane holds edits that are not on disk
  const [savedTick, setSavedTick] = useState(0);                   // a save landed, edits were given up, a file was reloaded
  const [unsavedPrompt, setUnsavedPrompt] = useState(null);        // { names, resolve }: Save / Don't Save / Cancel
  const lineCountRef = useRef({ left: { id: null, length: -1, lines: 1, at: 0 }, right: { id: null, length: -1, lines: 1, at: 0 } });
  const fileRuleRef = useRef({ left: null, right: null });
  const [statusMessage, setStatusMessage] = useState('');
  // an action offered with the message ({ label, title, run }): "Reveal in Finder" for a file that is not opened
  const [statusAction, setStatusAction] = useState(null);
  const statusMessageTimer = useRef(null);
  const showStatusMessage = (text, action = null) => {
    setStatusMessage(text);
    setStatusAction(action);
    if (statusMessageTimer.current) clearTimeout(statusMessageTimer.current);
    statusMessageTimer.current = setTimeout(() => { setStatusMessage(''); setStatusAction(null); }, 12000);
  };
  // The FILES tree lists every file. Text files open in the editor (Markdown, or the code mode), images in the
  // image viewer. A file that is neither - one of the binary kinds by its name, or a file whose bytes turn out
  // not to be text when the main process reads it ('not-text') - says so in the status bar, with Reveal, and
  // NOTHING is opened: it never reaches an editor, so it can never be saved or reformatted by one.
  const sayUnsupportedFile = (doc) => {
    clearModified(doc.id);   // (the click is the user seeing the file: its "changed outside" mark goes)
    const ext = fileExtension(fsPathOf(doc.id));
    showStatusMessage(
      ext ? `Opening ${ext} files isn't supported yet` : `Opening "${middleEllipsis(nameOf(fsPathOf(doc.id)), 32)}" isn't supported yet`,
      isFsLibraryRemote() ? undefined : { label: revealLabel(), title: `${revealLabel()}: ${fsPathOf(doc.id)}`, run: () => storage.reveal(LIBRARY_FS, doc.id) },
    );
  };
  /** Answers true when the document was refused on its name alone (a binary kind). */
  const refuseUnsupportedFile = (doc) => {
    if (!doc || !isFsId(doc.id) || fsKindOf(doc.id) !== 'binary') return false;
    sayUnsupportedFile(doc);
    return true;
  };
  /** A file that could not be opened because it is not text: said like any unsupported file. True when that was it. */
  const refusedAsNotText = (doc, error) => {
    if (!doc || !isFsId(doc.id) || error?.code !== 'not-text') return false;
    sayUnsupportedFile(doc);
    return true;
  };
  // --- Files: every open file tab has its own buffer (src/utils/fileBuffers.js) ---------------------------------
  // A pane holds the text of the file it shows. A file TAB that is not shown keeps its unsaved text in the
  // buffer store, so switching tabs never asks and never loses an edit. getDocument() below is what every
  // "open this in a pane" path of the page calls: for a file whose tab holds unsaved text it answers the file
  // WITH THAT TEXT (the tab's, not the disk's), and notes what is on disk as the pane's "saved" text, so the
  // pane is dirty exactly as the tab was. getStoredDocument() is the plain read (the disk, the database).
  const buffersVersion = useSyncExternalStore(subscribeFileBuffers, fileBuffersVersion, fileBuffersVersion);
  const pendingBaselineRef = useRef(new Map());   // id -> the text on disk, for the pane that is about to show the buffer
  const savedTextRef = useRef(new Map());         // id -> the text a save of this session last wrote
  /** The unsaved text of a file's tab: its background buffer, or what the pane showing it holds. null: none. */
  function tabBufferOf(id) {
    const stored = getBuffer(id);
    if (stored) return { ...stored, stored: true };
    settleSheet('left'); settleSheet('right');
    if (currentDocumentRef.current?.id === id && paneIsDirty('left')) return { content: leftPaneTextRef.current.content, saved: lastSavedRef.current.content, stored: false };
    if (rightPaneRef.current?.currentDocument?.id === id && paneIsDirty('right')) return { content: rightPaneRef.current.content, saved: lastSavedRightRef.current.content, stored: false };
    return null;
  }
  async function getDocument(id) {
    if (!isFsId(id)) return getStoredDocument(id);
    const buffer = tabBufferOf(id);
    if (!buffer) return getStoredDocument(id);
    let fresh = null;
    try { fresh = await getStoredDocument(id); } catch { /* it cannot be read now: the tab still has its text */ }
    const onDisk = fresh ? fresh.content : null;
    pendingBaselineRef.current.set(id, onDisk ?? buffer.saved);
    // the file changed (or went) on disk while the tab held unsaved text: neither is overwritten - the notice
    // asks (Keep mine / Reload theirs) now that the tab is shown
    if (buffer.stored && (onDisk === null || onDisk !== buffer.saved)) {
      markBufferConflict(id, { deleted: onDisk === null });
      setFileConflicts((prev) => (prev[id] ? prev : { ...prev, [id]: { deleted: onDisk === null } }));
      if (onDisk === null) markUnavailable([id]); else setModifiedFiles((prev) => new Set(prev).add(id));
    }
    return { ...(fresh || fsDocumentOf(id)), content: buffer.content };
  }
  /** Is this id a sheet's (a .jsheet file, or a record of the database whose kind is 'sheet')? */
  const isSheetId = (id) => (isFsId(id) ? isSheetDocument(id) : documents.some((d) => d.id === id && d.kind === SHEET_KIND));
  /** Has this document a Markdown preview (a database document, or a Markdown file - never a sheet)? */
  const canPreview = (id) => (isFsId(id) ? isMarkdownPath(fsPathOf(id)) : !isSheetId(id));
  // what the viewer of each pane shows (an image, a PDF, an audio file), for the status bar: { [id]: info }
  const [imageInfo, setImageInfo] = useState({});
  const imageInfoHandlers = useRef(new Map());
  const imageInfoHandler = (id) => {
    if (!imageInfoHandlers.current.has(id)) {
      imageInfoHandlers.current.set(id, (info) => setImageInfo((prev) => {
        if (!info) { if (!(id in prev)) return prev; const next = { ...prev }; delete next[id]; return next; }
        return prev[id] && JSON.stringify(prev[id]) === JSON.stringify(info) ? prev : { ...prev, [id]: info };
      }));
    }
    return imageInfoHandlers.current.get(id);
  };
  useEffect(() => () => { if (statusMessageTimer.current) clearTimeout(statusMessageTimer.current); }, []);
  // which sections the sidebar shows (the menus' View submenu), per device. Files' own visibility is the
  // library's (kept by the main process with its folder).
  const [notesVisible, setNotesVisible] = useLocalStorage('documentSidebarDocumentsVisible', true);
  const [templatesVisible, setTemplatesVisible] = useLocalStorage('documentSidebarTemplatesVisible', false);
  const [notesCollapsed, setNotesCollapsed] = useLocalStorage('documentDocumentsSectionCollapsed', false);
  const [filesCollapsed, setFilesCollapsed] = useLocalStorage('documentFilesSectionCollapsed', false);

  /** Read the folder's tree again (cheap: names and sizes, no text). Answers the list it set. */
  // The tree is listed AS FAR AS IT IS OPEN: the library folder and the folders the sidebar has expanded
  // (expandedFoldersRef; the sidebar says when that changes). Nothing below a closed folder is read.
  // ("Show hidden files" changes what the library is asked for - .git and the like - so the tree is read again)
  const showHiddenFiles = useFilesHidden().show;
  async function refreshFiles(expanded = null) {
    if (Array.isArray(expanded)) expandedFoldersRef.current = expanded;
    const state = fsRef.current;
    // (until the library's state has arrived from the main process nothing is known: the files' tabs wait)
    if (fsAvailable && !isFsStateLoaded()) return filesRef.current;
    if (!fsAvailable || !state.visible || !state.root || state.missing) {
      const none = { ...NO_FILES, loaded: true };
      filesRef.current = none;
      setFiles(none);
      return none;
    }
    const seq = ++refreshSeqRef.current;
    const listing = { ...(await listFsLibrary(expandedFoldersRef.current)), loaded: true };
    if (seq !== refreshSeqRef.current) return filesRef.current;   // a later refresh is on its way: its answer is the tree
    filesRef.current = listing;
    setFiles(listing);
    setFilesTick((n) => n + 1);
    // the folder went away while the app was running: the state says so (the section shows "Folder not found")
    if (listing.error?.code === 'folder-missing' || listing.error?.code === 'not-found') refreshFsState();
    return listing;
  }
  // the tree follows the folder: chosen, changed, shown, hidden, found again
  useEffect(() => {
    refreshFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshFiles is recreated per render and reads the library's state through a ref
  }, [fs.root, fs.visible, fs.missing, fsStateLoaded, showHiddenFiles]);
  /** Is a file's tab still good? Unknown yet, or the Files section is shown: kept. */
  const fileTabKept = (id) => {
    const list = filesRef.current;
    const state = fsRef.current;
    if (!list.loaded) return true;
    // The section is closed: its tabs go. Shown: the tab stays - the tree lists only the folders that are open, so
    // whether the file itself is still there is asked of the disk, and a file that is gone is marked unavailable.
    return !!(state.root && state.visible) && isFsId(id);
  };
  const clearModified = (id) => setModifiedFiles((prev) => { if (!prev.has(id)) return prev; const next = new Set(prev); next.delete(id); return next; });
  const clearFileConflict = (id) => setFileConflicts((prev) => { if (!(id in prev)) return prev; const next = { ...prev }; delete next[id]; return next; });
  const rememberFileInfo = (doc) => { if (doc && isFsId(doc.id)) setFileInfo((prev) => ({ ...prev, [doc.id]: { eol: doc.eol, bom: doc.bom, encoding: doc.encoding, mixedEol: doc.mixedEol } })); };

  // Split view - persist across app restarts
  const [splitViewEnabled, setSplitViewEnabled] = useLocalStorage('documentSplitViewEnabled', false);
  const [splitPosition, setSplitPosition] = useLocalStorage('document-split-position', 50); // Percentage
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  // writeDebounceMs=400: rightPane.content updates on every right-pane keystroke; debounce the
  // full-document JSON.stringify + synchronous localStorage write so typing doesn't pay for it.
  // React state still updates synchronously (controlled textarea + 1s autosave effect unaffected),
  // and the hook flushes pending writes on unmount/beforeunload so nothing is lost.
  const [rightPane, setRightPane] = useLocalStorage('documentRightPane', {
    currentDocument: null,
    title: '',
    content: '',
    category: 'General',
    openTabs: [],
  }, 400);

  // Side previews (src/utils/sidePreview.js): a document's live preview as a tab of the OTHER pane, opened from
  // the tab's context menu ("Preview in Right Pane" / "Preview in Left Pane"). They are their own tabs, kept
  // apart from the panes' document tabs (openTabs / rightPane.openTabs hold documents only, and the left ones
  // follow the account's devices): a pane with a preview is shown beside the other whatever splitViewEnabled
  // says, and a preview goes when its document stops being a tab of the opposite pane. Persisted, so a reload
  // brings the previews back with their documents' tabs. The phone layout has no panes: nothing is shown there
  // (and nothing is forgotten: the stored previews are left as they are).
  const [storedSidePreviews, setStoredSidePreviews] = useLocalStorage(SIDE_PREVIEWS_KEY, emptySidePreviews());
  const splitPanesAvailable = useSplitPanesAvailable();
  const [sidePreviewFocus, setSidePreviewFocus] = useState({ pane: null, token: 0 });
  const leftTabIds = useMemo(() => openTabs.map((t) => t.id), [openTabs]);
  const rightPaneTabs = rightPane.openTabs;
  const rightTabIds = useMemo(() => rightPaneTabs.map((t) => t.id), [rightPaneTabs]);
  const sidePreviews = useMemo(
    () => (isMobile ? emptySidePreviews() : pruneSidePreviews(normalizeSidePreviews(storedSidePreviews), { left: leftTabIds, right: rightTabIds })),
    [isMobile, storedSidePreviews, leftTabIds, rightTabIds],
  );
  const updateSidePreviews = (change) => setStoredSidePreviews((prev) => change(normalizeSidePreviews(prev)));
  // a preview whose document is no longer a tab of the opposite pane (closed, deleted, moved over) is closed for good
  useEffect(() => {
    if (isMobile) return;
    setStoredSidePreviews((prev) => {
      const whole = normalizeSidePreviews(prev);
      const pruned = pruneSidePreviews(whole, { left: leftTabIds, right: rightTabIds });
      return pruned === whole ? prev : pruned;
    });
  }, [isMobile, leftTabIds, rightTabIds, setStoredSidePreviews]);
  const leftPaneDocumentId = currentDocument?.id ?? null;
  const rightPaneDocumentId = rightPane.currentDocument?.id ?? null;
  // what each pane shows instead of its editor: a preview's document id, or null (the editor)
  const leftSidePreview = activeSidePreview(sidePreviews.left, { documentTabs: openTabs.length, paneDocumentId: leftPaneDocumentId });
  const rightSidePreview = activeSidePreview(sidePreviews.right, { documentTabs: rightPaneTabs.length, paneDocumentId: rightPaneDocumentId });
  const hasSidePreviews = sidePreviews.left.ids.length > 0 || sidePreviews.right.ids.length > 0;
  // a pane whose editor moved on to another document shows that document: the preview it covered is a tab again
  const leftPreviewCovered = sidePreviews.left.active != null && leftSidePreview == null;
  const rightPreviewCovered = sidePreviews.right.active != null && rightSidePreview == null;
  useEffect(() => {
    if (!leftPreviewCovered && !rightPreviewCovered) return;
    setStoredSidePreviews((prev) => {
      let next = normalizeSidePreviews(prev);
      if (leftPreviewCovered) next = showPaneEditor(next, 'left');
      if (rightPreviewCovered) next = showPaneEditor(next, 'right');
      return next;
    });
  }, [leftPreviewCovered, rightPreviewCovered, setStoredSidePreviews]);
  // the tab strips: the pane's documents, then its previews (named after their document's tab, which follows a rename)
  const sidePreviewTabs = (pane) => {
    const sourceTabs = pane === 'left' ? rightPaneTabs : openTabs;
    return sidePreviews[pane].ids.map((id) => {
      const source = sourceTabs.find((t) => t.id === id);
      return { id: previewTabId(id), previewOf: id, title: source?.title || 'Untitled', category: 'Preview', inCloud: source?.inCloud };
    });
  };
  const leftStripTabs = sidePreviews.left.ids.length ? [...openTabs, ...sidePreviewTabs('left')] : openTabs;
  const rightStripTabs = sidePreviews.right.ids.length ? [...rightPaneTabs, ...sidePreviewTabs('right')] : rightPaneTabs;
  // the split is on when the user split the view, and whenever a preview needs its pane
  const splitActive = splitViewEnabled || hasSidePreviews;

  // Session persistence
  const [innerSidebarVisible, setInnerSidebarVisible] = useLocalStorage('innerSidebarVisible', true);

  // "Find in Files" floating window: { open, scope } where scope is
  // { category } (category context menu) or null (search everywhere)
  const [findInFiles, setFindInFiles] = useState({ open: false, scope: null });
  // the pane last clicked or focused: the status bar is about its document
  const [activePane, setActivePane] = useState('left');
  // (a folder of the Files section arrives as { category: <folder>, library: 'fs' }: its scope is 'Files/<folder>')
  const openFindInFiles = (scope = null) => setFindInFiles({ open: true, scope: scope ? { category: scope.library === LIBRARY_FS ? filesScopeOf(scope.category) : scope.category } : null });
  const closeFindInFiles = () => setFindInFiles((prev) => ({ ...prev, open: false }));

  // The Find in Files shortcut (app.findInFiles in src/shortcuts/registry.js,
  // Ctrl/Cmd+Shift+F by default) anywhere on this page, the editor included
  useShortcut('app.findInFiles', () => openFindInFiles(null));

  // Listen for inner sidebar visibility changes
  useEffect(() => {
    function handleInnerSidebarVisibilityChange(event) {
      setInnerSidebarVisible(event.detail.visible);
    }

    window.addEventListener('innerSidebarVisibilityChange', handleInnerSidebarVisibilityChange);
    return () => window.removeEventListener('innerSidebarVisibilityChange', handleInnerSidebarVisibilityChange);
  }, [setInnerSidebarVisible]);

  // Note: Document opening from chat mentions is handled via selectedDocumentId prop from JQLBuilder
  // The prop-based approach prevents duplicate document tabs
  // Auto-save timers
  const autoSaveTimerRef = useRef(null);
  const rightAutoSaveTimerRef = useRef(null);
  const lastSavedRef = useRef({ title: '', content: '', category: '' });
  const lastSavedRightRef = useRef({ title: '', content: '', category: '' });
  // The right pane's text was typed into since this page mounted. Until then what the pane holds is only what
  // was restored from localStorage, and the stored document may replace it; from then on it may hold text the
  // autosave has not written yet (see rightPaneHasUnsavedEdits).
  const rightPaneEditedRef = useRef(false);
  const editRightPane = (patch) => {
    rightPaneEditedRef.current = true;
    setRightPane(prev => ({ ...prev, ...patch }));
  };
  // Does the right pane hold edits that are not in the stored document yet - typed inside the autosave's
  // second, or while a save is still in flight (lastSavedRightRef moves only once a save has landed)? Such text
  // must never be replaced by a re-read of the stored copy.
  const rightPaneHasUnsavedEdits = (pane) => rightPaneEditedRef.current && !!pane && (
    pendingSheets.has(sheetKeyOf('right'))
    || pane.title !== lastSavedRightRef.current.title
    || pane.content !== lastSavedRightRef.current.content
    || pane.category !== lastSavedRightRef.current.category
  );

  // The left pane's title, text and category as they are now. The cloud-sync handlers are bound when a
  // document is opened, not on every keystroke: read through this ref they see what was typed since.
  const leftPaneTextRef = useRef({ title: '', content: '', category: 'General' });
  // Does the left pane hold edits the autosave has not written yet (lastSavedRef moves once a save has landed)?
  // Such text must never be replaced by a copy that arrived from another device.
  const leftPaneHasUnsavedEdits = () => (
    pendingSheets.has(sheetKeyOf('left'))
    || leftPaneTextRef.current.title !== lastSavedRef.current.title
    || leftPaneTextRef.current.content !== lastSavedRef.current.content
    || leftPaneTextRef.current.category !== lastSavedRef.current.category
  );

  // Track handled props to prevent duplicates
  const lastSelectedDocumentIdRef = useRef(null);
  const lastCreateNewRef = useRef(null);

  // Persist current document ID across app restarts
  const [currentDocumentId, setCurrentDocumentId] = useLocalStorage('currentDocumentId', null);

  // Refs for always getting current state in event handlers (fixes closure bug)
  const currentDocumentRef = useRef(null);
  const openTabsRef = useRef([]);
  const currentDocumentIdRefValue = useRef(null);
  const rightPaneRef = useRef(null);
  const categoriesRef = useRef([]);

  // Keep refs in sync with state
  useEffect(() => {
    currentDocumentRef.current = currentDocument;
  }, [currentDocument]);

  useEffect(() => {
    categoriesRef.current = categories;
  }, [categories]);

  useEffect(() => {
    openTabsRef.current = openTabs;
  }, [openTabs]);

  useEffect(() => {
    currentDocumentIdRefValue.current = currentDocumentId;
  }, [currentDocumentId]);

  useEffect(() => {
    rightPaneRef.current = rightPane;
  }, [rightPane]);

  useEffect(() => {
    leftPaneTextRef.current = { title, content, category };
  }, [title, content, category]);
  // A LARGE sheet's text is written a moment after its last change, not with every change (src/utils/sheets/
  // large.js): until then its editor holds a change this page has not seen. settleSheet(pane) has the text written
  // now and puts it where the page reads a pane's text - called before a pane's text is saved, stashed or left.
  // Answers the text, or null when nothing was pending.
  function sheetKeyOf(pane) {
    const doc = pane === 'left' ? currentDocumentRef.current : rightPaneRef.current?.currentDocument;
    return doc ? `${pane}:${doc.id}` : '';
  }
  function settleSheet(pane) {
    const key = sheetKeyOf(pane);
    if (!key || !pendingSheets.has(key)) return null;
    const text = pendingSheets.take(key);
    if (typeof text !== 'string') return null;
    if (pane === 'left') { leftPaneTextRef.current = { ...leftPaneTextRef.current, content: text }; setContent(text); }
    else { rightPaneRef.current = { ...rightPaneRef.current, content: text }; editRightPane({ content: text }); }
    return text;
  }

  // Listen to WebSocket connection status
  useEffect(() => {
    // The central server (if this app has one: the home server provides it,
    // src/utils/cloudCentralSync.js) reports its connection here; without one
    // nothing ever arrives and the status stays null (no indicator).
    const unsubscribe = onConnectionStatusChange((data) => {
      const connected = data.connected;
      setCentralServerStatus(connected ? 'online' : 'offline');
      // (the Working Offline / Back Online notifications are the app's,
      // src/hooks/useConnectionNotices.js, so a page switch never loses one)
      setIsOnline(connected);
    });

    return unsubscribe;
  }, []);

  // Load documents and templates on mount - run once only
  useEffect(() => {
    loadDocuments();
    loadTemplates();
    loadEngineTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Empty dependency array - run once on mount only

  // Local first: a document opens from IndexedDB at once; the home server's
  // changes arrive in the background (pullNow right after the open, then the
  // engine's own cycles) and show in the editor's notice strip (the
  // NoticeBanner under the toolbar, like the offline / read-only notices)
  // when they touch the open document - never as a wait or a pop-up.
  // { kind: 'info' | 'warning', text, copyId?, copyTitle? } while visible:
  // an info notice goes by itself after a few seconds, a conflict stays
  // until dismissed (it carries "Open conflict copy").
  const [syncNotice, setSyncNotice] = useState(null);
  const syncNoticeTimer = useRef(null);
  const showSyncNotice = (text, kind = 'info', extra = {}) => {
    // keyed to the document it is about: another document opens clean
    setSyncNotice({ text, kind, docId: currentDocumentIdRefValue.current, ...extra });
    if (syncNoticeTimer.current) clearTimeout(syncNoticeTimer.current);
    syncNoticeTimer.current = kind === 'info' ? setTimeout(() => setSyncNotice(null), 6000) : null;
  };
  const dismissSyncNotice = () => { if (syncNoticeTimer.current) clearTimeout(syncNoticeTimer.current); setSyncNotice(null); };
  const openDocumentById = async (id) => {
    if (isFsId(id)) { await openLinkedFile(fsPathOf(id)); return; }
    const doc = await getDocument(id);
    if (doc) { dismissSyncNotice(); await selectDocumentInFront(doc); }
  };
  // A [[file:...]] link was followed (src/utils/fileLinks.js): the file opens the way a click on its row in the
  // Files tree opens it - a text file in the editor, an image / PDF / audio file in its viewer, a kind that
  // cannot be opened says so in the status bar - and the tree shows it (its folders open, its row selected).
  // A path that is not a plain one below the folder is never asked for; a file that is gone says so and its
  // links turn to "File not found".
  const [revealedFile, setRevealedFile] = useState(null);
  async function openLinkedFile(path) {
    if (!isSafeFilePath(path)) return;
    const unavailable = fileLinksUnavailableReason();
    if (unavailable) { showStatusMessage(unavailable); return; }
    let there;
    try { there = await fsPathsExist([path]); } catch { there = null; }
    if (there && there[path] !== true) {
      noteFileLinkMissing(path);
      showStatusMessage(`"${middleEllipsis(nameOf(path), 40)}" was not found in Files`);
      return;
    }
    dismissSyncNotice();
    setRevealedFile((prev) => ({ path, token: (prev?.token || 0) + 1 }));
    await selectDocumentInFront({ id: fsIdOf(path) });
  }
  // The editor's live title/content for the sync refresh below (an effect
  // registered once must not read stale state)
  const editorRef = useRef({ title: '', content: '' });
  useEffect(() => { editorRef.current = { title, content }; }, [title, content]);

  // Changes applied from the home server (src/sync/syncEngine.js): refresh
  // the list, and the open document when it changed on the server and the
  // editor holds no unsaved edits (an edit in progress is kept: it is newer
  // and will be sent).
  useEffect(() => {
    async function onSyncApplied(event) {
      const collections = event?.detail?.collections || [];
      if (!collections.includes('documents') && !collections.includes('documentCategories')) return;
      await loadDocuments();
      const id = currentDocumentIdRefValue.current;
      if (id == null) return;
      const fresh = await getDocument(id);
      if (!fresh) return;
      const last = lastSavedRef.current;
      const editorClean = last && last.title === editorRef.current.title && last.content === editorRef.current.content;
      if (!editorClean) return;
      if (fresh.content !== last.content || fresh.title !== last.title || (fresh.category || 'General') !== last.category) {
        // untouched since it opened: update it in place (the editor keeps its scroll and caret)
        setCurrentDocument(fresh);
        setTitle(fresh.title);
        setContent(fresh.content || '');
        setCategory(fresh.category || 'General');
        lastSavedRef.current = { title: fresh.title, content: fresh.content || '', category: fresh.category || 'General' };
        showSyncNotice('Updated from another device');
      }
    }
    // the engine resolved a concurrent edit of the open document (newer wins, the loser is kept as a conflict copy)
    function onSyncConflict(event) {
      const d = event?.detail;
      if (!d || d.table !== 'documents' || d.id !== currentDocumentIdRefValue.current) return;
      if (d.outcome === 'remote-won') showSyncNotice(`A newer version arrived from another device - this is it; yours was kept as the conflict copy "${d.copyTitle || 'conflict copy'}".`, 'warning', { copyId: d.copyId, copyTitle: d.copyTitle });
      else showSyncNotice('A concurrent edit arrived from another device; your newer version was kept.', 'warning');
    }
    window.addEventListener('syncApplied', onSyncApplied);
    window.addEventListener('syncConflict', onSyncConflict);
    return () => { window.removeEventListener('syncApplied', onSyncApplied); window.removeEventListener('syncConflict', onSyncConflict); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load machine ID on mount
  useEffect(() => {
    async function loadMachineId() {
      const machineId = await getMachineId();
      setCurrentMachineId(machineId);
    }
    loadMachineId();
  }, []);

  // Event handlers for cloud sync - needs current document references
  useEffect(() => {
    // Listen for cloud documents received event
    async function handleCloudDocumentsReceived(event) {
      // Use refs to get current values (fixes closure bug with empty dependency array)
      const currentDoc = currentDocumentRef.current;
      const tabs = openTabsRef.current;
      const currentDocId = currentDocumentIdRefValue.current;
      const rPane = rightPaneRef.current;

      console.log('[DocumentsPage] Cloud documents received:', event.detail);
      console.log('[DocumentsPage] Current state:', {
        currentDocumentId: currentDoc?.id,
        currentDocumentTitle: currentDoc?.title,
        persistedDocumentId: currentDocId,
        openTabsCount: tabs.length,
        openTabIds: tabs.map(t => ({ id: t.id, title: t.title }))
      });

      // Targeted update: cloudSync's processDocumentQueue reports exactly
      // which local documents each incoming message affected
      // ({action, documentId} per result), so update just those documents in
      // state instead of reloading the entire list + category data + open
      // documents on every peer's change (the old full-reload hotspot).
      // Same merge-instead-of-refetch philosophy as handleCloudUploadSuccess.
      const results = Array.isArray(event.detail?.results) ? event.detail.results : null;
      if (!results) {
        // Unknown event shape (no per-document results) - fall back to a
        // full reload so nothing is missed.
        await loadDocuments();
        return;
      }

      // Removals were already applied to IndexedDB by
      // receiveDocumentFromCentral: 'deleted' (we are not the owner - local
      // copy removed) or 'removed_metadata' (we own it - it became local-only).
      const deletedIds = results
        .filter(r => r.action === 'deleted' && r.documentId != null)
        .map(r => r.documentId);
      const changedIds = [...new Set(results
        .filter(r => (r.action === 'created' || r.action === 'updated' || r.action === 'removed_metadata') && r.documentId != null)
        .map(r => r.documentId))];

      if (deletedIds.length === 0 && changedIds.length === 0) {
        return; // every message was rejected/ignored - nothing changed locally
      }

      // Fetch fresh copies of just the affected documents (single-row reads)
      const freshDocs = new Map();
      for (const id of changedIds) {
        const freshDoc = await getDocument(id);
        if (freshDoc) freshDocs.set(id, freshDoc);
      }

      // Update the documents list in place. The list state is metadata-only
      // (see loadDocuments), so strip `content` before merging; freshDocs
      // keeps the full copies for the editor-pane updates further down.
      setDocuments(prev => {
        const next = prev.filter(d => !deletedIds.includes(d.id));
        for (const [id, fresh] of freshDocs) {
          const { content: _content, ...freshMeta } = fresh;
          const idx = next.findIndex(d => d.id === id);
          if (idx >= 0) next[idx] = freshMeta;
          else next.push(freshMeta);
        }
        return next;
      });

      // Refresh category state only when this batch can actually change it:
      // a document was created/deleted, or an update carries a category we
      // don't have yet.
      const needCategoryRefresh =
        deletedIds.length > 0 ||
        results.some(r => r.action === 'created') ||
        [...freshDocs.values()].some(d => d.category && !categoriesRef.current.includes(d.category));
      if (needCategoryRefresh) {
        setCategories(await getCategories());
        setDocumentCategoryData(await getDocumentCategories());
      }

      // Deleted-tab cleanup (kept from the full-reload era, now driven by the
      // removal results instead of a before/after list diff)
      const deletedTabIds = deletedIds.filter(id =>
        tabs.some(t => t.id === id) || rPane?.openTabs?.some(t => t.id === id)
      );

      if (deletedTabIds.length > 0) {
        console.log('[DocumentsPage] Documents deleted by central server removal:', deletedTabIds);
      }

      // Remove deleted tabs and switch if necessary
      if (deletedTabIds.length > 0) {
        const remainingTabs = tabs.filter(t => !deletedTabIds.includes(t.id));
        setOpenTabs(remainingTabs);

        // Also clean up right pane tabs
        const remainingRightTabs = rPane?.openTabs?.filter(t => !deletedTabIds.includes(t.id)) || [];
        if (remainingRightTabs.length !== rPane?.openTabs?.length) {
          if (remainingRightTabs.length === 0) {
            // No tabs left in right pane, close split view
            console.log('[DocumentsPage] Right pane has no tabs left, closing split view');
            setRightPane({
              currentDocument: null,
              title: '',
              content: '',
              category: 'General',
              openTabs: []
            });
            setSplitViewEnabled(false);
          } else {
            // Some tabs remain, just update the tab list
            setRightPane(prev => ({
              ...prev,
              openTabs: remainingRightTabs
            }));
          }
        }

        // If current document was deleted, switch to another tab
        if (currentDoc && deletedTabIds.includes(currentDoc.id)) {
          console.log('[DocumentsPage] Current document was deleted, switching tabs');

          if (remainingTabs.length > 0) {
            // Switch to the last remaining tab
            const nextTab = remainingTabs[remainingTabs.length - 1];
            const nextDoc = await getDocument(nextTab.id);
            if (nextDoc) {
              setCurrentDocument(nextDoc);
              setCurrentDocumentId(nextDoc.id);
              setTitle(nextDoc.title);
              setContent(nextDoc.content || '');
              setCategory(nextDoc.category || 'General');

              lastSavedRef.current = {
                title: nextDoc.title,
                content: nextDoc.content || '',
                category: nextDoc.category || 'General',
              };
            }
          } else {
            // No tabs left, clear everything
            setCurrentDocument(null);
            setCurrentDocumentId(null);
            setTitle('');
            setContent('');
            setCategory('General');
          }
        }
      }

      // Refresh open tabs that were actually affected by this batch
      let currentDocWasUpdated = false;

      if (tabs.length > 0) {
        console.log('[DocumentsPage] Checking open tabs for updates...');

        // Update tab metadata only for tabs whose document changed
        for (const tab of tabs) {
          if (deletedTabIds.includes(tab.id)) continue; // Skip deleted tabs

          const updatedDoc = freshDocs.get(tab.id);
          if (updatedDoc) {
            console.log(`[DocumentsPage] Tab ${tab.id} (${tab.title}) - found update, inCloud:`, updatedDoc.inCloud);

            // Always update tab metadata (for cloud icons, styling, etc.)
            setOpenTabs(prev => prev.map(t =>
              t.id === updatedDoc.id
                ? { ...t, title: updatedDoc.title, category: updatedDoc.category, inCloud: updatedDoc.inCloud, ownerId: updatedDoc.ownerId }
                : t
            ));

            // Only update editor content if this document is CURRENTLY VISIBLE AND ACTIVE
            // We ONLY check currentDoc.id - if it's null, we don't update content
            // This prevents using stale persisted state to switch tabs unexpectedly
            // (the pane as it is NOW: the reads above took a moment, and the editor may have moved on to
            // another document meanwhile - that one must not be replaced by this update)
            const isCurrentlyVisible = currentDoc?.id === updatedDoc.id && currentDocumentRef.current?.id === updatedDoc.id;

            if (isCurrentlyVisible) {
              // Unsaved local changes: what the pane holds now, not what it held when this handler was bound
              // (the document's opening) - text typed since, inside the autosave's second, counts
              if (leftPaneHasUnsavedEdits()) {
                console.log('[DocumentsPage] Document has unsaved local changes - keeping local version');
                // Update metadata but keep the content
                const live = leftPaneTextRef.current;
                setCurrentDocument(prev => ({ ...prev, ...updatedDoc, title: live.title, content: live.content, category: live.category }));
              } else {
                console.log('[DocumentsPage] Document is currently active - updating content:', updatedDoc.title);
                setCurrentDocument(updatedDoc);
                setTitle(updatedDoc.title);
                setContent(updatedDoc.content || '');
                setCategory(updatedDoc.category || 'General');

                lastSavedRef.current = {
                  title: updatedDoc.title,
                  content: updatedDoc.content || '',
                  category: updatedDoc.category || 'General',
                };
              }

              currentDocWasUpdated = true;
            } else {
              console.log(`[DocumentsPage] Document ${updatedDoc.title} updated in background - tab metadata only`);
            }
          }
        }
      }

      // Fallback: Only refresh current document if it wasn't already handled in the tabs loop above
      // This handles edge cases where document is open but not in a tab
      if (currentDoc?.id && !currentDocWasUpdated && tabs.length === 0) {
        console.log('[DocumentsPage] No tabs open - refreshing current document as fallback');
        const updatedDoc = currentDocumentRef.current?.id === currentDoc.id ? freshDocs.get(currentDoc.id) : null;
        if (updatedDoc) {
          // Unsaved local changes, as the pane is now (see the open tab's branch above)
          if (leftPaneHasUnsavedEdits()) {
            console.log('[DocumentsPage] Document has unsaved local changes - keeping local version');
            // Update metadata but keep the content
            const live = leftPaneTextRef.current;
            setCurrentDocument(prev => ({ ...prev, ...updatedDoc, title: live.title, content: live.content, category: live.category }));
          } else {
            setCurrentDocument(updatedDoc);
            setTitle(updatedDoc.title);
            setContent(updatedDoc.content || '');
            setCategory(updatedDoc.category || 'General');

            lastSavedRef.current = {
              title: updatedDoc.title,
              content: updatedDoc.content || '',
              category: updatedDoc.category || 'General',
            };

            console.log('[DocumentsPage] Refreshed current document:', updatedDoc.title);
          }
        }
      }

      // Handle right pane if document was deleted
      if (rPane?.currentDocument?.id && deletedTabIds.includes(rPane.currentDocument.id)) {
        console.log('[DocumentsPage] Right pane document was deleted, switching');

        const remainingRightTabs = rPane.openTabs.filter(t => !deletedTabIds.includes(t.id));

        if (remainingRightTabs.length > 0) {
          // Switch to another tab in right pane
          const nextTab = remainingRightTabs[remainingRightTabs.length - 1];
          const nextDoc = await getDocument(nextTab.id);
          if (nextDoc) {
            setRightPane(prev => ({
              ...prev,
              currentDocument: nextDoc,
              title: nextDoc.title,
              content: nextDoc.content || '',
              category: nextDoc.category || 'General',
              openTabs: remainingRightTabs
            }));

            lastSavedRightRef.current = {
              title: nextDoc.title,
              content: nextDoc.content || '',
              category: nextDoc.category || 'General',
            };
          }
        } else {
          // No tabs left in right pane, close it
          setRightPane({
            currentDocument: null,
            title: '',
            content: '',
            category: 'General',
            openTabs: []
          });
          setSplitViewEnabled(false);
        }
      }
      // Refresh right pane document if open, not deleted, and affected
      else if (rPane?.currentDocument?.id) {
        // (the pane as it is now, after the reads above: what was typed meanwhile counts, and a pane that
        // moved on to another document is left alone)
        const paneNow = rightPaneRef.current;
        const updatedDoc = paneNow?.currentDocument?.id === rPane.currentDocument.id ? freshDocs.get(rPane.currentDocument.id) : null;
        if (updatedDoc) {
          // Check if there are unsaved local changes in right pane
          const hasUnsavedChanges =
            paneNow.title !== lastSavedRightRef.current.title ||
            paneNow.content !== lastSavedRightRef.current.content ||
            paneNow.category !== lastSavedRightRef.current.category;

          if (hasUnsavedChanges) {
            console.log('[DocumentsPage] Right pane has unsaved local changes - keeping local version');
            // Update metadata but keep the content
            setRightPane(prev => ({
              ...prev,
              currentDocument: { ...updatedDoc, title: prev.title, content: prev.content, category: prev.category },
              openTabs: prev.openTabs.map(tab =>
                tab.id === updatedDoc.id
                  ? { ...tab, title: updatedDoc.title, category: updatedDoc.category, inCloud: updatedDoc.inCloud, ownerId: updatedDoc.ownerId }
                  : tab
              ),
            }));
          } else {
            setRightPane(prev => ({
              ...prev,
              currentDocument: updatedDoc,
              title: updatedDoc.title,
              content: updatedDoc.content || '',
              category: updatedDoc.category || 'General',
              openTabs: prev.openTabs.map(tab =>
                tab.id === updatedDoc.id
                  ? { ...tab, title: updatedDoc.title, category: updatedDoc.category, inCloud: updatedDoc.inCloud, ownerId: updatedDoc.ownerId }
                  : tab
              ),
            }));

            lastSavedRightRef.current = {
              title: updatedDoc.title,
              content: updatedDoc.content || '',
              category: updatedDoc.category || 'General',
            };

            console.log('[DocumentsPage] Refreshed right pane document:', updatedDoc.title);
          }
        }
      }
    }

    // Listen for local document upload to cloud
    async function handleDocumentUploadedToCloud(event) {
      console.log('[DocumentsPage] Document uploaded to cloud event received:', event.detail);
      // Reload documents to refresh cloud status in UI
      console.log('[DocumentsPage] Reloading documents...');
      await loadDocuments();
      console.log('[DocumentsPage] Documents reloaded');

      // Note: loadDocuments() already handles refreshing the currentDocument metadata
      // We don't need to do it again here
    }

    // Listen for document updates (from FloatingDraft or other components)
    async function handleDocumentUpdated(event) {
      const updatedDoc = event.detail;
      if (!updatedDoc || !updatedDoc.id) return;

      console.log('[DocumentsPage] Document updated event received:', updatedDoc.title);

      // Refresh documents list to update metadata
      await loadDocuments();

      // Update tabs in both panes
      setOpenTabs(prev => prev.map(tab =>
        tab.id === updatedDoc.id
          ? { ...tab, title: updatedDoc.title, category: updatedDoc.category }
          : tab
      ));

      setRightPane(prev => ({
        ...prev,
        openTabs: prev.openTabs.map(tab =>
          tab.id === updatedDoc.id
            ? { ...tab, title: updatedDoc.title, category: updatedDoc.category }
            : tab
        )
      }));

      // Update currently open document if it's the one that was updated
      // This allows changes from FloatingDraft to appear in DocumentEditor
      if (currentDocument && updatedDoc.id === currentDocument.id) {
        console.log('[DocumentsPage] Updating current document from FloatingDraft changes');
        setTitle(updatedDoc.title);
        setContent(updatedDoc.content || '');
        setCategory(updatedDoc.category || 'General');
        // Update lastSavedRef to prevent auto-save from triggering
        lastSavedRef.current = {
          title: updatedDoc.title,
          content: updatedDoc.content || '',
          category: updatedDoc.category || 'General'
        };
      }

      // Update right pane document if it's the one that was updated
      if (rightPane.currentDocument && updatedDoc.id === rightPane.currentDocument.id) {
        console.log('[DocumentsPage] Updating right pane document from FloatingDraft changes');
        setRightPane(prev => ({
          ...prev,
          title: updatedDoc.title,
          content: updatedDoc.content || '',
          category: updatedDoc.category || 'General'
        }));
        // Update lastSavedRef to prevent auto-save from triggering
        lastSavedRightRef.current = {
          title: updatedDoc.title,
          content: updatedDoc.content || '',
          category: updatedDoc.category || 'General'
        };
      }
    }

    // The central server refused an edit to a shared document (no Read &
    // Write grant): the editor is read-only and resynced; tell the user why.
    function handleSharedWriteRejected(event) {
      if (event.detail?.kind !== 'document') return;
      const title = event.detail?.title;
      addNotification({
        type: 'warning',
        title: 'Read-only',
        message: `You can view ${title ? `"${title}"` : 'this document'} but not edit it.`
      });
    }

    window.addEventListener('cloudDocumentsReceived', handleCloudDocumentsReceived);
    window.addEventListener('documentUploadedToCloud', handleDocumentUploadedToCloud);
    window.addEventListener('documentUpdated', handleDocumentUpdated);
    window.addEventListener('sharedWriteRejected', handleSharedWriteRejected);

    return () => {
      // Remove event listeners (WebSocket cleanup is handled by first useEffect)
      window.removeEventListener('cloudDocumentsReceived', handleCloudDocumentsReceived);
      window.removeEventListener('documentUploadedToCloud', handleDocumentUploadedToCloud);
      window.removeEventListener('documentUpdated', handleDocumentUpdated);
      window.removeEventListener('sharedWriteRejected', handleSharedWriteRejected);
    };
    // Cloud-sync handlers re-bind when the open panes change; the loaders
    // they call are recreated per render and intentionally excluded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDocument, rightPane]);

  // Restore open tabs and current document on mount
  useEffect(() => {
    if ((documents.length > 0 || files.loaded) && openTabs.length > 0) {
      // A tab is kept while its document exists. A note: in the database's list (left alone until that list
      // has arrived). A file: in the folder's tree - or the tree is not known (a folder that is missing,
      // unreadable or cut short keeps its tabs: they are unavailable, not gone).
      // (a file that is not in the folder any more - removed while the app was closed, or by another app - keeps
      // its tab too, marked unavailable: the user closes it, it does not vanish)
      // (the tree lists only the folders that are open, so each file's own existence is asked of the disk)
      if (files.loaded && fs.visible && !fs.missing && !files.error) {
        const asked = [...openTabs, ...rightPane.openTabs].map((t) => t.id).filter((id) => isFsId(id) && !unavailableFilesRef.current.has(id));
        if (asked.length) {
          Promise.all(asked.map((id) => diskVersionOf(id).then((v) => (v === null ? id : null)).catch(() => null))).then((answers) => {
            const gone = answers.filter((id) => id && !unavailableFilesRef.current.has(id));
            if (gone.length) markUnavailable(gone);
          });
        }
      }
      const tabExists = (tab) => (isFsId(tab.id) ? fileTabKept(tab.id) : (documents.length === 0 || !!documents.find(doc => doc.id === tab.id)));
      const listed = (id) => (isFsId(id) ? fsDocumentOf(id) : documents.find(d => d.id === id));
      // Restore left pane tabs by reloading documents
      const validTabs = openTabs.filter(tabExists);
      if (validTabs.length !== openTabs.length) {
        setOpenTabs(validTabs);
      }

      // Restore current document if it exists. Skipped while an external
      // open request (selectedDocumentId: chat citation, Tasks page
      // "Create Document In") is still in flight: its handleSelectDocument
      // started before this list load finished, and restoring the persisted
      // id here would race it and could win, leaving the wrong document open.
      if (currentDocumentId && !currentDocument && !selectedDocumentId && (isFsId(currentDocumentId) ? files.loaded : documents.length > 0)) {
        const doc = listed(currentDocumentId);
        if (doc) {
          handleSelectDocument({ id: currentDocumentId });
        } else if (!isFsId(currentDocumentId) || !fileTabKept(currentDocumentId)) {
          setCurrentDocumentId(null);
        }
      }

      // Restore right pane tabs
      if (rightPane.openTabs.length > 0) {
        const validRightTabs = rightPane.openTabs.filter(tabExists);
        if (validRightTabs.length !== rightPane.openTabs.length) {
          setRightPane(prev => ({ ...prev, openTabs: validRightTabs }));
        }

        // Restore right pane current document
        if (rightPane.currentDocument && !tabExists(rightPane.currentDocument)) {
          setRightPane(prev => ({
            ...prev,
            currentDocument: null,
            title: '',
            content: '',
            category: 'General'
          }));
        } else if (rightPane.currentDocument) {
          // Reload right pane document. The documents list is metadata-only,
          // so fetch the full body for the editor.
          // This effect runs on EVERY refresh of the list (a rename, a lock, a sync, an import, a tab opened
          // from another device), not only when the page loads: the stored copy may replace the pane's text
          // only while the pane holds nothing newer. Text typed and not saved yet stays - checked on the pane
          // as it is when the read comes back, so what was typed during the read counts too - and so does a
          // pane that moved on to another document meanwhile. The autosave then writes that text as usual.
          // (a file is re-read by the folder watcher's own handler, which also tells the user; a file with a
          // conflict waiting for an answer is never replaced here)
          const docMeta = isFsId(rightPane.currentDocument.id) ? null : documents.find(d => d.id === rightPane.currentDocument.id);
          if (docMeta && !rightPaneHasUnsavedEdits(rightPaneRef.current)) {
            (async () => {
              const doc = await getDocument(docMeta.id);
              const pane = rightPaneRef.current;
              if (doc && pane?.currentDocument?.id === doc.id && !rightPaneHasUnsavedEdits(pane)) {
                lastSavedRightRef.current = {
                  title: doc.title,
                  content: doc.content || '',
                  category: doc.category || 'General'
                };
                setRightPane(prev => (prev.currentDocument?.id !== doc.id ? prev : {
                  ...prev,
                  currentDocument: doc,
                  title: doc.title,
                  content: doc.content || '',
                  category: doc.category || 'General'
                }));
              }
            })();
          }
        }
      }
    }
    // Tab restoration deliberately runs only when documents arrive (the database's list, or the folder's
    // tree); openTabs and the pane state are reconciliation targets, not triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents, files]);

  // Load selected document from props
  useEffect(() => {
    if (selectedDocumentId) {
      // Always open the document when selectedDocumentId changes
      lastSelectedDocumentIdRef.current = selectedDocumentId;
      selectDocumentInFront({ id: selectedDocumentId });
    } else {
      // Reset the ref when selectedDocumentId is cleared
      lastSelectedDocumentIdRef.current = null;
    }
    // handleSelectDocument is recreated per render; the prop is the trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDocumentId]);

  // Handle external create request
  useEffect(() => {
    if (externalCreateNew && externalCreateNew !== lastCreateNewRef.current) {
      lastCreateNewRef.current = externalCreateNew;
      handleCreateDocument();
    }
    // handleCreateDocument is recreated per render; the prop is the trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalCreateNew]);

  // Handle interactive template submission
  useEffect(() => {
    async function handleCreateFromTemplate(event) {
      const { templateName, values } = event.detail;

      try {
        // Find template by name
        const template = documentTemplates.find(t => t.name === templateName);

        if (!template) {
          addNotification({
            type: 'error',
            title: 'Template Not Found',
            message: `Template "${templateName}" not found!`
          });
          return;
        }

        // Replace all {placeholder} values in the template content
        let filledContent = template.content;
        Object.keys(values).forEach(key => {
          const placeholder = `{${key}}`;
          const value = values[key];
          while (filledContent.indexOf(placeholder) !== -1) {
            filledContent = filledContent.replace(placeholder, value);
          }
        });

        // Create new document with filled content
        const newDocId = await createDocument({
          title: `${template.name} - ${new Date().toLocaleString()}`,
          content: filledContent,
          category: 'General'
        });

        // Fetch the full document
        const newDoc = await getDocument(newDocId);

        // Add to documents list (metadata-only state - drop the body;
        // handleSelectDocument below re-fetches the full document anyway)
        const { content: _content, ...newDocMeta } = newDoc;
        setDocuments(prevDocs => [newDocMeta, ...prevDocs]);

        // Refresh categories
        const cats = await getCategories();
        setCategories(cats);

        // Open the new document
        handleSelectDocument({ id: newDoc.id });
      } catch (error) {
        console.error('Error creating document from template:', error);
        addNotification({
          type: 'error',
          title: 'Creation Failed',
          message: 'Failed to create document from template.'
        });
      }
    }

    window.addEventListener('createDocumentFromTemplate', handleCreateFromTemplate);

    return () => {
      window.removeEventListener('createDocumentFromTemplate', handleCreateFromTemplate);
    };
    // The template-create handler reads current templates/documents (the
    // listed deps); its helper fns are recreated per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentTemplates, documents]);

  // Files: the rule of each pane's file - the chosen mode, made less frequent by the file's size (its lines are
  // counted again when its length has changed enough, or a moment has passed: not on every keystroke)
  // (a sheet - a .jsheet file - is counted in ROWS: its text is one line of JSON)
  const linesOfText = (id, text) => (isSheetDocument(id) ? sheetRowsOfText(text) : countLines(text));
  const linesOfPane = (pane, id, text) => {
    const c = lineCountRef.current[pane];
    const now = Date.now();
    if (c.id === id && c.length === text.length) return c.lines;
    if (c.id === id && c.length >= 0 && Math.abs(text.length - c.length) < 4000 && now - c.at < 1500) return c.lines;
    lineCountRef.current[pane] = { id, length: text.length, lines: linesOfText(id, text), at: now };
    return lineCountRef.current[pane].lines;
  };
  const leftRuleKey = currentDocument && isFsId(currentDocument.id) ? JSON.stringify(effectiveRule(filesAutoSave, linesOfPane('left', currentDocument.id, content || ''))) : '';
  const rightRuleKey = rightPane.currentDocument && isFsId(rightPane.currentDocument.id) ? JSON.stringify(effectiveRule(filesAutoSave, linesOfPane('right', rightPane.currentDocument.id, rightPane.content || ''))) : '';
  const leftRule = useMemo(() => (leftRuleKey ? JSON.parse(leftRuleKey) : null), [leftRuleKey]);
  const rightRule = useMemo(() => (rightRuleKey ? JSON.parse(rightRuleKey) : null), [rightRuleKey]);
  useEffect(() => { fileRuleRef.current = { left: leftRule, right: rightRule }; }, [leftRule, rightRule]);
  // which files hold edits that are not on disk (the dot on the tab and in the tree, "Unsaved" in the status bar)
  useEffect(() => {
    const next = new Set();
    if (paneIsDirty('left')) next.add(currentDocumentRef.current.id);
    if (paneIsDirty('right')) next.add(rightPaneRef.current.currentDocument.id);
    for (const id of dirtyBufferIds()) next.add(id);   // (the tabs that hold unsaved text in the background)
    setDirtyFiles((prev) => (prev.size === next.size && Array.from(next).every((id) => prev.has(id)) ? prev : next));
  }, [content, rightPane.content, currentDocument?.id, rightPane.currentDocument?.id, savedTick, fileSaving, buffersVersion]);
  // A pane now shows a file whose tab held a buffer: the pane holds the text from here on (the buffer goes),
  // and the pane's "saved" text is what is on disk - so the pane is as dirty as the tab was.
  useEffect(() => {
    let changed = false;
    for (const [pane, doc] of [['left', currentDocument], ['right', rightPane.currentDocument]]) {
      if (!doc || !isFsId(doc.id)) continue;
      if (pendingBaselineRef.current.has(doc.id)) {
        const saved = pendingBaselineRef.current.get(doc.id);
        pendingBaselineRef.current.delete(doc.id);
        const last = pane === 'left' ? lastSavedRef : lastSavedRightRef;
        last.current = { ...last.current, content: saved };
        if (pane === 'right') rightPaneEditedRef.current = true;
        changed = true;
      }
      if (hasBuffer(doc.id)) dropBuffer(doc.id);
    }
    if (changed) setSavedTick((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by the ids: the documents' other fields do not matter here
  }, [currentDocument?.id, rightPane.currentDocument?.id]);
  // A pane moved on from a file whose tab is still open: what was typed and not saved stays as the tab's buffer.
  const paneSnapshotRef = useRef({ left: null, right: null });
  useEffect(() => {
    const now = {
      left: currentDocument && isFsId(currentDocument.id) ? { id: currentDocument.id, content: content || '', saved: lastSavedRef.current.content } : null,
      right: rightPane.currentDocument && isFsId(rightPane.currentDocument.id) ? { id: rightPane.currentDocument.id, content: rightPane.content || '', saved: lastSavedRightRef.current.content } : null,
    };
    const shown = new Set([now.left?.id, now.right?.id]);
    const open = new Set([...openTabs, ...rightPane.openTabs].map((t) => t.id));
    for (const pane of ['left', 'right']) {
      const before = paneSnapshotRef.current[pane];
      if (!before || shown.has(before.id) || !open.has(before.id)) continue;
      const saved = savedTextRef.current.has(before.id) ? savedTextRef.current.get(before.id) : before.saved;
      if (typeof saved === 'string') stashBuffer(before.id, before.content, saved);
    }
    paneSnapshotRef.current = now;
  });
  // The page goes (another page of the app is shown): what the panes hold unsaved stays as their tabs' buffers.
  useEffect(() => () => {
    for (const pane of ['left', 'right']) {
      const doc = pane === 'left' ? currentDocumentRef.current : rightPaneRef.current?.currentDocument;
      // (a large sheet whose last change is not written yet: a file's goes into its buffer below, a record's is saved)
      const settled = settleSheet(pane);
      if (doc && !isFsId(doc.id) && settled !== null) updateDocument(doc.id, { content: settled }).catch((error) => console.error('Failed to save sheet:', error));
      if (!doc || !isFsId(doc.id) || !paneIsDirty(pane)) continue;
      stashBuffer(doc.id, pane === 'left' ? leftPaneTextRef.current.content : rightPaneRef.current.content, (pane === 'left' ? lastSavedRef : lastSavedRightRef).current.content);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- settleSheet reads the panes through refs
  }, []);
  const filesAutoSaveRef = useRef(filesAutoSave);
  useEffect(() => { filesAutoSaveRef.current = filesAutoSave; }, [filesAutoSave]);
  const saveAllRef = useRef(null);
  useEffect(() => { saveAllRef.current = saveAllPanes; });
  // "Save All" of the window's close / quit prompt: the panes and every background buffer
  useEffect(() => { setSaveAllHandler(() => saveAllRef.current?.()); return () => setSaveAllHandler(null); }, []);
  // On focus change: the editor lost the focus. On window change (and on focus change): the window did.
  useEffect(() => {
    const saveIf = (pane, modes) => { const rule = fileRuleRef.current[pane]; if (rule && modes.includes(rule.mode) && paneIsDirty(pane)) saveFilePane(pane); };
    const onFocusOut = (e) => {
      for (const pane of ['left', 'right']) {
        const box = document.querySelector(`[data-testid="documents-pane-${pane}"]`);
        // (the editor of a text, or of a sheet: the focus left it - not when it moved on inside it)
        const EDITOR = '.cm-editor, [data-testid="sheet-editor"]';
        if (box && box.contains(e.target) && e.target.closest?.(EDITOR) && !(e.relatedTarget && box.contains(e.relatedTarget) && e.relatedTarget.closest?.(EDITOR))) saveIf(pane, ['onFocusChange']);
      }
    };
    const onWindowBlur = () => {
      saveIf('left', ['onFocusChange', 'onWindowChange']); saveIf('right', ['onFocusChange', 'onWindowChange']);
      // (the tabs in the background follow their own rule)
      for (const id of dirtyBufferIds()) { const rule = ruleOfFile(id); if (rule && (rule.mode === 'onFocusChange' || rule.mode === 'onWindowChange')) saveFileNow(id); }
    };
    // closing / reloading / quitting with unsaved files: never silently (the desktop app asks Save All / Don't Save / Cancel)
    const onBeforeUnload = (e) => { if (paneIsDirty('left') || paneIsDirty('right') || dirtyBufferIds().length > 0) { e.preventDefault(); e.returnValue = ''; } };
    document.addEventListener('focusout', onFocusOut);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => { document.removeEventListener('focusout', onFocusOut); window.removeEventListener('blur', onWindowBlur); window.removeEventListener('beforeunload', onBeforeUnload); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers read the panes and the rules through refs
  }, []);
  useShortcut('editor.save', () => { saveActivePane(); });
  const saveKeyLabel = useShortcutLabel('editor.save');   // ("⌘S" / "Ctrl+S", or what Save was rebound to: the status bar's Auto save note names it)
  useShortcut('editor.saveAll', () => { saveAllPanes(); });

  // Auto-save when content changes (left pane)
  useEffect(() => {
    if (!currentDocument) return;

    // Clear existing timer
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }

    // Set new timer (a document: 1 second, as ever; a file: its rule - only "after delay" has a timer at all)
    const fileRule = isFsId(currentDocument.id) ? leftRule : null;
    if (fileRule && fileRule.mode !== 'afterDelay') return undefined;
    autoSaveTimerRef.current = setTimeout(() => {
      handleAutoSave();
    }, fileRule ? fileRule.delay : 1000);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, category, leftRule?.mode, leftRule?.delay]); // Removed currentDocument from deps - only trigger on content changes

  // Auto-save when right pane content changes
  useEffect(() => {
    if (!rightPane.currentDocument) return;

    // Clear existing timer
    if (rightAutoSaveTimerRef.current) {
      clearTimeout(rightAutoSaveTimerRef.current);
    }

    // Set new timer (a file: its rule, as in the left pane)
    const fileRule = isFsId(rightPane.currentDocument.id) ? rightRule : null;
    if (fileRule && fileRule.mode !== 'afterDelay') return undefined;
    rightAutoSaveTimerRef.current = setTimeout(() => {
      handleRightPaneAutoSave();
    }, fileRule ? fileRule.delay : 1000);

    return () => {
      if (rightAutoSaveTimerRef.current) {
        clearTimeout(rightAutoSaveTimerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightPane.title, rightPane.content, rightPane.category, rightRule?.mode, rightRule?.delay]); // Removed rightPane.currentDocument from deps

  // Load documents
  async function loadDocuments() {
    console.log('[DocumentsPage] loadDocuments() called');
    try {
      setLoading(true);
      // Metadata-only projection: the `documents` list state feeds the
      // sidebar/tabs/sort/bulk-op filters, none of which read `content`.
      // Every path that opens a document in an editor pane fetches the full
      // body itself via getDocument(id).
      const docs = await getDocumentsMetadata();

      console.log('[DocumentsPage] Loaded documents:', {
        total: docs.length,
        cloudDocs: docs.filter(d => d.inCloud === true).length
      });

      // Debug: Log cloud documents
      const cloudDocs = docs.filter(d => d.inCloud === true);
      if (cloudDocs.length > 0) {
        console.log('[DocumentsPage] Cloud documents details:', cloudDocs.map(d => ({
          id: d.id,
          title: d.title,
          inCloud: d.inCloud,
          ownerId: d.ownerId,
          cloudDocumentId: d.cloudDocumentId
        })));
      }

      setDocuments(docs);
      console.log('[DocumentsPage] ✓ Documents state updated');

      const cats = await getCategories();
      setCategories(cats);

      // Load category data with icons
      const categoryData = await getDocumentCategories();
      setDocumentCategoryData(categoryData);

      // Refresh currently open document if it exists (to pick up cloudDocumentId and other metadata changes)
      if (currentDocument) {
        const updatedDoc = await getDocument(currentDocument.id);
        if (updatedDoc) {
          // Check if document metadata changed (especially cloudDocumentId, inCloud, or locked)
          if (updatedDoc.cloudDocumentId !== currentDocument.cloudDocumentId ||
              updatedDoc.inCloud !== currentDocument.inCloud ||
              updatedDoc.locked !== currentDocument.locked) {
            console.log('[DocumentsPage] Refreshing current document metadata (not content):', {
              title: updatedDoc.title,
              hadCloudId: !!currentDocument.cloudDocumentId,
              nowHasCloudId: !!updatedDoc.cloudDocumentId,
              locked: updatedDoc.locked
            });
            // Only update the document object with metadata, don't touch content/title/category states
            // Those are being actively edited by the user
            setCurrentDocument(updatedDoc);
          }
        }
      }

      // Refresh right pane document if it exists
      if (rightPane.currentDocument) {
        const updatedDoc = await getDocument(rightPane.currentDocument.id);
        if (updatedDoc) {
          if (updatedDoc.cloudDocumentId !== rightPane.currentDocument.cloudDocumentId ||
              updatedDoc.inCloud !== rightPane.currentDocument.inCloud ||
              updatedDoc.locked !== rightPane.currentDocument.locked) {
            console.log('[DocumentsPage] Refreshing right pane document metadata (not content):', {
              title: updatedDoc.title,
              hadCloudId: !!rightPane.currentDocument.cloudDocumentId,
              nowHasCloudId: !!updatedDoc.cloudDocumentId,
              locked: updatedDoc.locked
            });
            // Only update the document object with metadata
            setRightPane(prev => ({
              ...prev,
              currentDocument: updatedDoc
            }));
          }
        }
      }
    } catch (error) {
      console.error('[DocumentsPage] Failed to load documents:', error);
    } finally {
      setLoading(false);
    }
  }

  // Sort documents based on selected option (memoized — this component re-renders on every
  // editor keystroke, and the sort only depends on documents/sort mode/machine id)
  const sortedDocuments = useMemo(() => [...documents].sort((a, b) => {
    if (documentSortBy === 'title') {
      return a.title.localeCompare(b.title);
    } else if (documentSortBy === 'date') {
      return (b.updatedAt || 0) - (a.updatedAt || 0); // Newest first
    } else if (documentSortBy === 'cloud') {
      // Categorize documents
      const aIsOtherCloud = a.inCloud && a.ownerId !== currentMachineId;
      const bIsOtherCloud = b.inCloud && b.ownerId !== currentMachineId;

      // If one is other's cloud and one isn't, prioritize the non-other-cloud
      if (aIsOtherCloud && !bIsOtherCloud) return 1;  // a goes down
      if (!aIsOtherCloud && bIsOtherCloud) return -1; // b goes down

      // Within same category, sort by date (newest first)
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    }
    return 0;
  }), [documents, documentSortBy, currentMachineId]);

  // Load templates
  async function loadTemplates() {
    try {
      const templates = await getDocumentTemplates();
      setDocumentTemplates(templates);

      const cats = await getTemplateCategories();
      setTemplateCategories(cats);
    } catch (error) {
      console.error('Failed to load templates:', error);
    }
  }

  async function loadEngineTemplates() {
    try {
      const templates = await getEngineTemplates();
      setEngineTemplates(templates);
    } catch (error) {
      console.error('Failed to load engine templates:', error);
    }
  }

  function handleSearchInEngine(template, selectedText) {
    setCurrentEngineTemplate(template);
    setPrefilledSearchText(selectedText);
    setShowEngineInputModal(true);
  }

  // Template management functions
  async function handleCreateTemplate() {
    setEditingTemplate(null);
    setShowTemplateModal(true);
  }

  async function handleEditTemplate(template) {
    setEditingTemplate(template);
    setShowTemplateModal(true);
  }

  async function handleSaveTemplate(templateData) {
    try {
      if (editingTemplate) {
        await updateDocumentTemplate(editingTemplate.id, templateData);
      } else {
        await createDocumentTemplate(templateData);
      }
      await loadTemplates();
      setShowTemplateModal(false);
      setEditingTemplate(null);
    } catch (error) {
      console.error('Failed to save template:', error);
      addNotification({
        type: 'error',
        title: 'Save Failed',
        message: 'Failed to save template.'
      });
    }
  }

  async function handleDeleteTemplate(templateId) {
    const template = documentTemplates.find(t => t.id === templateId);
    setTemplateToDelete(template);
    setShowTemplateDeleteModal(true);
  }

  async function confirmDeleteTemplate() {
    if (!templateToDelete) return;

    try {
      await deleteDocumentTemplate(templateToDelete.id);
      await loadTemplates();
      setShowTemplateDeleteModal(false);
      setTemplateToDelete(null);
    } catch (error) {
      console.error('Failed to delete template:', error);
      addNotification({
        type: 'error',
        title: 'Delete Failed',
        message: 'Failed to delete template.'
      });
    }
  }

  function toggleTemplateCategory(category) {
    setExpandedTemplateCategories(prev => {
      if (prev.includes(category)) {
        return prev.filter(c => c !== category);
      } else {
        return [...prev, category];
      }
    });
  }

  // --- selecting several rows: one section at a time ---------------------------------------------------------
  /** End selecting in every section but `except`. */
  function endSelections(except = null) {
    if (except !== 'documents') { setDocumentSelectionMode(false); setSelectedDocuments([]); }
    if (except !== 'templates') { setTemplateSelectionMode(false); setSelectedTemplates([]); }
    if (except !== 'files') { setFileSelectionMode(false); setSelectedFileKeys([]); }
  }
  /** The selection of a section is now `ids` (selecting starts there if it had not, and ends elsewhere). */
  function setSectionSelection(section, ids) {
    endSelections(section);
    if (section === 'documents') { setDocumentSelectionMode(true); setSelectedDocuments(ids); }
    if (section === 'templates') { setTemplateSelectionMode(true); setSelectedTemplates(ids); }
    if (section === 'files') { setFileSelectionMode(true); setSelectedFileKeys(ids); }
  }
  function toggleFileSelectionMode() {
    if (fileSelectionMode) endSelections(); else setSectionSelection('files', []);
  }

  function toggleTemplateSelectionMode() {
    if (templateSelectionMode) endSelections(); else setSectionSelection('templates', []);
  }

  function toggleTemplateSelection(templateId) {
    setSelectedTemplates(prev => {
      if (prev.includes(templateId)) {
        return prev.filter(id => id !== templateId);
      } else {
        return [...prev, templateId];
      }
    });
  }

  async function handleDuplicateTemplate(template) {
    try {
      await createDocumentTemplate({
        ...template,
        id: undefined,
        name: `${template.name} (Copy)`,
      });
      await loadTemplates();
    } catch (error) {
      console.error('Failed to duplicate template:', error);
      addNotification({
        type: 'error',
        title: 'Duplicate Failed',
        message: 'Failed to duplicate template.'
      });
    }
  }

  // Import a single template
  async function handleImportTemplate(templateData) {
    try {
      const newTemplate = await createDocumentTemplate({
        name: templateData.name || 'Untitled Template',
        content: templateData.content || '',
        tags: templateData.tags || [],
        category: templateData.category || 'General',
        description: templateData.description || '',
      });

      await loadTemplates();
      return newTemplate;
    } catch (error) {
      console.error('Failed to import template:', error);
      throw error;
    }
  }

  async function handleExportTemplates() {
    try {
      const dataStr = JSON.stringify(documentTemplates, null, 2);
      const dataBlob = new Blob([dataStr], { type: 'application/json' });
      const url = URL.createObjectURL(dataBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'document-templates.json';
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Failed to export templates:', error);
      addNotification({
        type: 'error',
        title: 'Export Failed',
        message: 'Failed to export templates.'
      });
    }
  }

  function handleTemplateContextMenu(e, template) {
    e.preventDefault();

    // Open at the cursor; a useLayoutEffect measures the rendered menu and
    // nudges it on-screen only if it actually overflows the viewport.
    const x = e.clientX;
    const y = e.clientY;

    // A selected row: the menu acts on the whole selection. Another row while a selection exists: the selection
    // becomes that row, and its own menu shows (as a file explorer does).
    if (templateSelectionMode && template && selectedTemplates.includes(template.id)) {
      setTemplateContextMenu({
        visible: true,
        x,
        y,
        type: 'bulk'
      });
    } else {
      if (templateSelectionMode && template && selectedTemplates.length > 0) setSelectedTemplates([template.id]);
      setTemplateContextMenu({
        visible: true,
        x,
        y,
        type: 'template',
        template: template
      });
    }
  }

  function handleCategoryContextMenu(e, category) {
    e.preventDefault();

    // Open at the cursor; a useLayoutEffect measures the rendered menu and
    // nudges it on-screen only if it actually overflows the viewport.
    const x = e.clientX;
    const y = e.clientY;

    setTemplateContextMenu({
      visible: true,
      x,
      y,
      type: 'category',
      category: category
    });
  }

  async function handleBulkTemplateDelete() {
    if (selectedTemplates.length === 0) return;
    setShowBulkTemplateDeleteModal(true);
  }

  async function confirmBulkTemplateDelete() {
    if (selectedTemplates.length === 0) return;

    try {
      for (const templateId of selectedTemplates) {
        await deleteDocumentTemplate(templateId);
      }
      await loadTemplates();
      setSelectedTemplates([]);
      setTemplateSelectionMode(false);
      setShowBulkTemplateDeleteModal(false);
    } catch (error) {
      console.error('Failed to delete templates:', error);
      addNotification({
        type: 'error',
        title: 'Delete Failed',
        message: 'Failed to delete templates.'
      });
    }
  }

  // Document selection handlers
  function toggleDocumentSelectionMode() {
    if (documentSelectionMode) endSelections(); else setSectionSelection('documents', []);
  }

  function toggleDocumentSelection(docId) {
    setSelectedDocuments(prev => {
      if (prev.includes(docId)) {
        return prev.filter(id => id !== docId);
      } else {
        return [...prev, docId];
      }
    });
  }

  async function handleBulkDocumentDelete() {
    if (selectedDocuments.length === 0) return;
    setBulkDeleteConfirmText('');
    setShowBulkDocumentDeleteModal(true);
  }

  async function confirmBulkDocumentDelete() {
    if (selectedDocuments.length === 0) return;

    // Check if any selected documents are locked
    const selectedDocs = documents.filter(doc => selectedDocuments.includes(doc.id));
    const lockedDocs = selectedDocs.filter(doc => doc.locked);

    if (lockedDocs.length > 0 && bulkDeleteConfirmText !== 'I REALLY DO') {
      addNotification({
        type: 'alert',
        title: 'Confirmation Required',
        message: 'You must type "I REALLY DO" to delete locked documents.'
      });
      return;
    }

    try {
      // Check if current documents are being deleted
      const leftPaneDocDeleted = currentDocument && selectedDocuments.includes(currentDocument.id);
      const rightPaneDocDeleted = rightPane.currentDocument && selectedDocuments.includes(rightPane.currentDocument.id);

      // Find next documents for each pane before deletion
      let nextDocIdLeft = null;
      let nextDocIdRight = null;

      if (leftPaneDocDeleted) {
        const remainingLeftTabs = openTabs.filter(t => !selectedDocuments.includes(t.id));
        if (remainingLeftTabs.length > 0) {
          nextDocIdLeft = remainingLeftTabs[0].id;
        }
      }

      if (rightPaneDocDeleted) {
        const remainingRightTabs = rightPane.openTabs.filter(t => !selectedDocuments.includes(t.id));
        if (remainingRightTabs.length > 0) {
          nextDocIdRight = remainingRightTabs[0].id;
        }
      }

      // Delete documents
      for (const docId of selectedDocuments) {
        await deleteDocument(docId);
      }

      const notesAfterBulk = await getDocumentsMetadata();
      setDocuments(notesAfterBulk);
      // (the tab that takes over may be a file's)
      const updatedDocs = [...notesAfterBulk, ...openFileDocs()];

      // Remove from tabs
      setOpenTabs(prev => prev.filter(t => !selectedDocuments.includes(t.id)));
      setRightPane(prev => ({
        ...prev,
        openTabs: prev.openTabs.filter(t => !selectedDocuments.includes(t.id)),
      }));

      // Handle left pane
      if (leftPaneDocDeleted) {
        if (nextDocIdLeft) {
          const nextDoc = updatedDocs.find(d => d.id === nextDocIdLeft);
          if (nextDoc) {
            await handleSelectDocument(nextDoc);
          } else {
            setCurrentDocument(null);
            setCurrentDocumentId(null);
            setTitle('');
            setContent('');
            setCategory('General');
          }
        } else {
          setCurrentDocument(null);
          setCurrentDocumentId(null);
          setTitle('');
          setContent('');
          setCategory('General');
        }
      }

      // Handle right pane
      if (rightPaneDocDeleted) {
        const remainingRightTabs = rightPane.openTabs.filter(t => !selectedDocuments.includes(t.id));

        if (nextDocIdRight) {
          // List state is metadata-only - fetch the full body for the editor
          const nextDoc = await getDocument(nextDocIdRight);
          if (nextDoc) {
            setRightPane({
              currentDocument: nextDoc,
              title: nextDoc.title,
              content: nextDoc.content || '',
              category: nextDoc.category || 'General',
              openTabs: remainingRightTabs,
            });

            lastSavedRightRef.current = {
              title: nextDoc.title,
              content: nextDoc.content || '',
              category: nextDoc.category || 'General',
            };
          } else {
            setRightPane({
              currentDocument: null,
              title: '',
              content: '',
              category: 'General',
              openTabs: remainingRightTabs,
            });
          }
        } else {
          setRightPane({
            currentDocument: null,
            title: '',
            content: '',
            category: 'General',
            openTabs: remainingRightTabs,
          });
        }

        // Close split view if no more tabs in right pane
        if (remainingRightTabs.length === 0) {
          setSplitViewEnabled(false);
        }
      }

      setSelectedDocuments([]);
      setDocumentSelectionMode(false);
      setShowBulkDocumentDeleteModal(false);
      setBulkDeleteConfirmText('');
    } catch (error) {
      console.error('Failed to delete documents:', error);
      addNotification({
        type: 'error',
        title: 'Delete Failed',
        message: 'Failed to delete documents.'
      });
    }
  }

  // "Move to Category" for the selection: the sidebar's bulk menu hands over the category picked in its submenu (the
  // same CategorySubmenu as one document's menu), or the one just created through its "Create New", and the ids
  async function handleBulkDocumentMove(targetCategory, ids = selectedDocuments) {
    if (!targetCategory) {
      addNotification({
        type: 'alert',
        title: 'No Category Selected',
        message: 'Please select or enter a category.'
      });
      return;
    }

    if (!ids || ids.length === 0) return;

    try {
      for (const docId of ids) {
        await updateDocumentCategory(docId, targetCategory);
      }
      await loadDocuments();
      // an open document that moved: its pane follows (as for one document), or its next save would move it back
      if (currentDocument && ids.includes(currentDocument.id)) setCategory(targetCategory);
      if (rightPane.currentDocument && ids.includes(rightPane.currentDocument.id)) {
        setRightPane(prev => ({ ...prev, category: targetCategory }));
      }
      setSelectedDocuments([]);
      setDocumentSelectionMode(false);
    } catch (error) {
      console.error('Failed to move documents:', error);
      addNotification({
        type: 'error',
        title: 'Move Failed',
        message: 'Failed to move documents.'
      });
    }
  }

  // Create new document
  // `library` says where: 'db' (a document of the database - the Documents section's +, its menus) or 'fs' (a file - the Files section's
  // +, its menus, "New File"). Without one - the shortcut, the empty page's button, a request from another page -
  // the new document goes where the active tab lives: a file's tab makes a file beside it, anything else a note.
  // (`open: false`: the Files tree names a new file in place first - an inline rename where it landed - and opens
  // it then; the new file's id is answered)
  // (`kind: 'sheet'`: a new Sheet in place of a document - a record with that kind, or "Untitled.jsheet")
  async function handleCreateDocument(category, library, { open = true, kind = null } = {}) {
    const sheet = kind === SHEET_KIND;
    const target = library || (currentDocument && isFileDocument(currentDocument) && fsRef.current.visible && !fsRef.current.missing ? LIBRARY_FS : 'db');
    if (target === LIBRARY_FS) {
      try {
        const folder = typeof category === 'string' ? category : (currentDocument && isFileDocument(currentDocument) ? folderOf(fsPathOf(currentDocument.id)) : '');
        const newId = await createDocument({ library: LIBRARY_FS, title: sheet ? sheetFileName('Untitled') : 'Untitled', content: sheet ? emptySheetText() : '', category: folder });
        await refreshFiles();
        if (open) await handleSelectDocument({ id: newId });
        return newId;
      } catch (error) {
        console.error('Failed to create file:', error);
        addNotification({ type: 'error', title: 'Creation Failed', message: error.message || 'Failed to create the file.' });
      }
      return;
    }
    try {
      // Determine the category for the new document:
      // 1. If category is explicitly provided, use it
      // 2. If currentDocument exists, use its category
      // 3. Otherwise, default to 'General'
      const targetCategory = category || (currentDocument && !isFileDocument(currentDocument) && currentDocument.category) || 'General';

      const newDocId = await createDocument({
        title: sheet ? 'Untitled Sheet' : 'Untitled Document',
        content: sheet ? emptySheetText() : '',
        category: targetCategory,
        ...(sheet && { kind: SHEET_KIND }),
      });

      await loadDocuments();

      // Switch to the newly created document
      await handleSelectDocument({ id: newDocId });

      // Dispatch event to notify other components
      window.dispatchEvent(new CustomEvent('documentUpdated', {
        detail: {
          id: newDocId,
          title: sheet ? 'Untitled Sheet' : 'Untitled Document',
          content: sheet ? emptySheetText() : '',
          category: targetCategory
        }
      }));

      if (onDocumentCreated) {
        onDocumentCreated(newDocId);
      }
    } catch (error) {
      console.error('Failed to create document:', error);
      addNotification({
        type: 'error',
        title: 'Creation Failed',
        message: 'Failed to create document.'
      });
    }
  }

  // "Import Sheet" (the Documents and Files menus): a CSV - or a .jsheet file - becomes a NEW sheet in the category /
  // folder the menu was opened for. The same dialog and the same sheet in both libraries; only where it is kept differs.
  const [sheetImport, setSheetImport] = useState(null);   // { library, category }
  async function handleImportSheet(data) {
    const where = sheetImport;
    if (!where) return;
    try {
      const text = serializeSheet(csvToSheet(data) || emptySheet());
      const name = (data.fileName || '').replace(/\.[A-Za-z0-9]+$/, '').trim() || 'Imported sheet';
      if (where.library === LIBRARY_FS) {
        const newId = await createDocument({ library: LIBRARY_FS, title: sheetFileName(name), content: text, category: where.category || '' });
        await refreshFiles();
        await handleSelectDocument({ id: newId });
      } else {
        const newId = await createDocument({ title: name, content: text, category: where.category || 'General', kind: SHEET_KIND });
        await loadDocuments();
        await handleSelectDocument({ id: newId });
      }
    } catch (error) {
      console.error('Failed to import the sheet:', error);
      addNotification({ type: 'error', title: 'Import Failed', message: error.message || 'The sheet could not be imported.' });
    }
  }

  // Select document
  async function handleSelectDocument(doc) {
    if (!doc || !doc.id) return;
    if (refuseUnsupportedFile(doc)) return;

    // If document is already the current document, do nothing
    if (currentDocument && currentDocument.id === doc.id) {
      console.log('[DocumentsPage] Document already open and active');
      return;
    }

    // Save current document before switching (a file that changed on disk meanwhile is not overwritten and not
    // left behind: the switch waits for the answer to its conflict notice)
    if (currentDocument && currentDocument.id !== doc.id) {
      if ((await saveCurrentDocument()) === false) return;
    }

    try {
      // Local first: the copy in IndexedDB opens now. With a home server the
      // latest changes are fetched in the background right away (the pull
      // goes first in that cycle); if they touch this document the handler
      // above updates it in place or reports the conflict - nothing waits.
      if (isSyncStarted()) pullNow({ timeout: 0 }).catch(() => {});
      const fullDoc = await getDocument(doc.id);
      if (fullDoc && isFsId(fullDoc.id)) { rememberFileInfo(fullDoc); clearModified(fullDoc.id); }
      if (!fullDoc && isFsId(doc.id)) {
        // the file is not there (moved to the trash, removed by another app): its tab stays, marked unavailable
        markUnavailable([doc.id]);
        // said where the eye is - the status bar - and kept in the notification history
        showStatusMessage(`"${middleEllipsis(nameOf(fsPathOf(doc.id)), 40)}" is not in the folder any more`);
        addNotification({ type: 'alert', title: 'File Not Available', message: `"${middleEllipsis(nameOf(fsPathOf(doc.id)), 40)}" is not in the folder any more. Its tab is kept; close it, or restore the file and open it again.` });
        return;
      }
      console.log('[DocumentsPage] Opening document:', {
        id: fullDoc?.id,
        title: fullDoc?.title,
        contentLength: fullDoc?.content?.length || 0,
        hasContent: !!fullDoc?.content,
        inCloud: fullDoc?.inCloud,
        ownerId: fullDoc?.ownerId
      });
      if (fullDoc) {
        // Check if document is already open in left pane tabs
        const isInLeftPane = openTabs.find(t => t.id === fullDoc.id);

        if (isInLeftPane) {
          // Just switch to it (it's already in tabs)
          console.log('[DocumentsPage] Switching to existing tab in left pane');
          setCurrentDocument(fullDoc);
          setCurrentDocumentId(fullDoc.id);
          setTitle(fullDoc.title);
          setContent(fullDoc.content || '');
          setCategory(fullDoc.category || 'General');

          lastSavedRef.current = {
            title: fullDoc.title,
            content: fullDoc.content || '',
            category: fullDoc.category || 'General',
          };
          return;
        }

        // Check if document is already open in right pane
        const isInRightPane = rightPane.openTabs.find(t => t.id === fullDoc.id);

        if (isInRightPane) {
          // Move it from right pane to left pane
          setCurrentDocument(fullDoc);
          setCurrentDocumentId(fullDoc.id);
          setTitle(fullDoc.title);
          setContent(fullDoc.content || '');
          setCategory(fullDoc.category || 'General');

          lastSavedRef.current = {
            title: fullDoc.title,
            content: fullDoc.content || '',
            category: fullDoc.category || 'General',
          };

          // Add to left pane tabs if not already there (checked on the list as it is now, not
          // on this render's copy: a tab synced in meanwhile must not be added a second time)
          setOpenTabs(prev => (prev.some(t => t.id === fullDoc.id) ? prev : [...prev, { id: fullDoc.id, title: fullDoc.title, category: fullDoc.category || 'General', inCloud: fullDoc.inCloud }]));

          // Remove from right pane
          const wasActiveInRight = rightPane.currentDocument?.id === fullDoc.id;
          setRightPane(prev => ({
            ...prev,
            openTabs: prev.openTabs.filter(t => t.id !== fullDoc.id)
          }));

          // If it was active in right pane, switch to another tab or close split view
          if (wasActiveInRight) {
            const remainingTabs = rightPane.openTabs.filter(t => t.id !== fullDoc.id);
            if (remainingTabs.length > 0) {
              const nextDoc = await getDocument(remainingTabs[remainingTabs.length - 1].id);
              if (nextDoc) {
                setRightPane(prev => ({
                  ...prev,
                  currentDocument: nextDoc,
                  title: nextDoc.title,
                  content: nextDoc.content || '',
                  category: nextDoc.category || 'General'
                }));
                lastSavedRightRef.current = {
                  title: nextDoc.title,
                  content: nextDoc.content || '',
                  category: nextDoc.category || 'General'
                };
              }
            } else {
              // Right pane is now empty - close split view
              setRightPane({
                currentDocument: null,
                title: '',
                content: '',
                category: 'General',
                openTabs: []
              });
              setSplitViewEnabled(false);
            }
          }
        } else {
          // Normal flow - open in left pane
          setCurrentDocument(fullDoc);
          setCurrentDocumentId(fullDoc.id);
          setTitle(fullDoc.title);
          setContent(fullDoc.content || '');
          setCategory(fullDoc.category || 'General');

          lastSavedRef.current = {
            title: fullDoc.title,
            content: fullDoc.content || '',
            category: fullDoc.category || 'General',
          };

          // Add to tabs if not already there (checked on the list as it is now, not on this
          // render's copy: a tab synced in meanwhile must not be added a second time)
          setOpenTabs(prev => (prev.some(t => t.id === fullDoc.id) ? prev : [...prev, { id: fullDoc.id, title: fullDoc.title, category: fullDoc.category || 'General', inCloud: fullDoc.inCloud }]));

          // If right pane has content, enable split view
          if (rightPane.openTabs.length > 0 && !splitViewEnabled) {
            setSplitViewEnabled(true);
          }
        }

        if (onDocumentOpened) {
          onDocumentOpened(fullDoc.id);
        }
      }
    } catch (error) {
      if (refusedAsNotText(doc, error)) return;
      console.error('Failed to load document:', error);
      addNotification({
        type: 'error',
        title: 'Load Failed',
        message: isFsId(doc.id) ? (error.message || 'The file could not be opened.') : 'Failed to load document.'
      });
      // (a file that cannot be opened - too large, not UTF-8 - says why where the eye is, too)
      if (isFsId(doc.id)) showStatusMessage(error.message || 'The file could not be opened.');
    }
  }

  // Find in Files result -> open the document in the left pane (its own tab,
  // or the existing one) and jump the editor to the matched line. When the
  // document is already the active one no switch happens, so the jump is
  // broadcast to the showing editor instead of left in the pending store.
  async function handleOpenFindResult(docId, line, range) {
    const alreadyActive = currentDocument?.id === docId;
    // the match is shown in the editor: it comes in front of a side preview covering it
    updateSidePreviews((state) => showPaneEditor(state, 'left'));
    if (!alreadyActive) {
      await handleSelectDocument({ id: docId });
    }
    requestEditorJumpToLine(docId, { line, range, broadcast: alreadyActive });
  }

  // Move document to right pane
  async function handleOpenInRightPane(doc) {
    if (!doc || !doc.id) return;
    if (refuseUnsupportedFile(doc)) return;
    // opened on purpose: the right pane shows its editor, not a side preview in front of it
    updateSidePreviews((state) => showPaneEditor(state, 'right'));

    // Save right pane document before switching
    if (rightPane.currentDocument && rightPane.currentDocument.id !== doc.id) {
      if ((await saveRightPaneDocument()) === false) return;
    }

    try {
      const fullDoc = await getDocument(doc.id);
      if (fullDoc && isFsId(fullDoc.id)) { rememberFileInfo(fullDoc); clearModified(fullDoc.id); }
      if (fullDoc) {
        // Calculate new right pane tabs
        const newRightTabs = rightPane.openTabs.find(t => t.id === fullDoc.id)
          ? rightPane.openTabs
          : [...rightPane.openTabs, { id: fullDoc.id, title: fullDoc.title, category: fullDoc.category || 'General', inCloud: fullDoc.inCloud }];

        // Open in right pane
        setSplitViewEnabled(true);
        setRightPane({
          currentDocument: fullDoc,
          title: fullDoc.title,
          content: fullDoc.content || '',
          category: fullDoc.category || 'General',
          openTabs: newRightTabs,
        });

        lastSavedRightRef.current = {
          title: fullDoc.title,
          content: fullDoc.content || '',
          category: fullDoc.category || 'General',
        };

        // Remove from left pane
        const wasActiveInLeft = currentDocument?.id === fullDoc.id;
        const remainingLeftTabs = openTabs.filter(t => t.id !== fullDoc.id);
        setOpenTabs(remainingLeftTabs);

        // If it was active in left pane, switch to another tab or clear
        if (wasActiveInLeft) {
          if (remainingLeftTabs.length > 0) {
            handleSelectDocument({ id: remainingLeftTabs[remainingLeftTabs.length - 1].id });
          } else {
            // Left pane is now empty - just clear it, right pane has content
            setCurrentDocument(null);
            setCurrentDocumentId(null);
            setTitle('');
            setContent('');
            setCategory('General');
          }
        }
      }
    } catch (error) {
      if (refusedAsNotText(doc, error)) return;
      console.error('Failed to move document to right pane:', error);
      if (isFsId(doc.id)) showStatusMessage(error.message || 'The file could not be opened.');
    }
  }

  // Tab management
  function handleTabClick(tab) {
    handleSelectDocument({ id: tab.id });
  }

  // A document opened on purpose (the sidebar, a link, a search result): the left pane shows its editor, also
  // when that document is already the one behind a side preview there
  function selectDocumentInFront(doc) {
    updateSidePreviews((state) => showPaneEditor(state, 'left'));
    return handleSelectDocument(doc);
  }

  // ---- side previews: the panes' tab strips hold document tabs and preview tabs; these route each to its own ----
  const paneDocumentId = (pane) => (pane === 'left' ? leftPaneDocumentId : rightPaneDocumentId);
  const handlePaneTabClick = (pane, tab) => {
    if (!tab) return undefined;
    if (tab.previewOf != null) {
      updateSidePreviews((state) => openSidePreview(state, pane, tab.previewOf, paneDocumentId(pane)));
      return undefined;
    }
    updateSidePreviews((state) => showPaneEditor(state, pane));
    return pane === 'left' ? handleTabClick(tab) : handleRightTabClick(tab);
  };
  const handlePaneTabClose = (pane, tabId) => {
    if (isPreviewTabId(tabId)) {
      const id = sidePreviews[pane].ids.find((x) => previewTabId(x) === tabId);
      if (id != null) updateSidePreviews((state) => closeSidePreview(state, pane, id));
      return;
    }
    // (the tab of the file a pane is in, with unsaved edits: saved, or asked about, before it goes)
    // (a file tab with unsaved text - shown or in the background: saved, or asked about, before it goes)
    if (isFsId(tabId)) {
      settleUnsavedFiles([tabId]).then((ok) => { if (ok) { forgetFile(tabId); if (pane === 'left') handleTabClose(tabId); else handleRightTabClose(tabId); } });
      return;
    }
    if (pane === 'left') handleTabClose(tabId); else handleRightTabClose(tabId);
  };
  // the preview tabs sit after the documents and stay there: only document tabs are reordered or moved across
  const handlePaneTabReorder = (pane, fromIndex, toIndex) => {
    const count = pane === 'left' ? openTabs.length : rightPaneTabs.length;
    if (fromIndex >= count) return;
    const target = Math.min(toIndex, count - 1);
    if (target === fromIndex) return;
    if (pane === 'left') handleTabReorder(fromIndex, target); else handleRightTabReorder(fromIndex, target);
  };
  const handlePaneTabDrop = (tabId, fromPane, toIndex) => {
    if (isPreviewTabId(tabId)) return;
    const count = fromPane === 'left' ? rightPaneTabs.length : openTabs.length;
    handleTabDrop(tabId, fromPane, Math.min(toIndex, count));
  };
  // "Preview in Right Pane" / "Preview in Left Pane": the document's preview as a tab of the other pane. Already
  // there: it is shown and takes the focus, never a second tab. The other pane's own tabs are not touched.
  function handlePreviewInOtherPane() {
    const id = tabContextMenuTarget;
    const from = tabContextMenuPane;
    setShowTabContextMenu(false);
    setTabContextMenuTarget(null);
    setTabContextMenuPane(null);
    if (id == null || !from || isPreviewTabId(id) || !splitPanesAvailable || !canPreview(id)) return;
    const to = otherPane(from);
    const already = sidePreviews[to].ids.some((x) => x === id);
    updateSidePreviews((state) => openSidePreview(state, to, id, paneDocumentId(to)));
    // a preview that was already there takes the focus; a new one leaves it where it is - in the editor being typed in
    if (already) setSidePreviewFocus((prev) => ({ pane: to, token: prev.token + 1 }));
  }
  const loadSidePreviewText = async (id) => (await getDocument(id))?.content || '';
  const sidePreviewPane = (pane, id) => (
    <ReadingAidsSurface className="flex-1 flex flex-col min-h-0 overflow-hidden" testId={`reading-aids-surface-preview-${pane}`}>
      <SidePreviewPane
        key={id}
        documentId={id}
        meta={documents.find((d) => d.id === id) || null}
        loadText={loadSidePreviewText}
        focusToken={sidePreviewFocus.pane === pane ? sidePreviewFocus.token : 0}
        isOnline={isOnline}
        onOpenDocumentById={openDocumentById}
        linkableDocuments={documents}
      />
    </ReadingAidsSurface>
  );

  function handleTabClose(tabId) {
    setOpenTabs(prev => {
      const newTabs = prev.filter(t => t.id !== tabId);
      // If closing active tab, switch to last tab. The shown document is the
      // stored currentDocumentId as much as the loaded currentDocument: a tab
      // closed (from another device) while this page was still loading left
      // currentDocumentId on a document with no tab, and the next load then
      // reopened it from that id while the synced row opened it too.
      if ((currentDocument?.id === tabId || currentDocumentId === tabId) && newTabs.length > 0) {
        handleSelectDocument({ id: newTabs[newTabs.length - 1].id });
      } else if (newTabs.length === 0) {
        // Left pane is now empty - just clear it
        setCurrentDocument(null);
        setCurrentDocumentId(null);
        setTitle('');
        setContent('');
        setCategory('General');
        // Right pane stays open if it has content
      }
      return newTabs;
    });
  }

  async function handleRightTabClick(tab) {
    // Just switch to this tab in the right pane (don't move it)
    if (!tab || !tab.id) return;

    // Save right pane document before switching
    if (rightPane.currentDocument && rightPane.currentDocument.id !== tab.id) {
      if ((await saveRightPaneDocument()) === false) return;
    }

    try {
      const fullDoc = await getDocument(tab.id);
      if (fullDoc && isFsId(fullDoc.id)) { rememberFileInfo(fullDoc); clearModified(fullDoc.id); }
      if (fullDoc) {
        setRightPane(prev => ({
          ...prev,
          currentDocument: fullDoc,
          title: fullDoc.title,
          content: fullDoc.content || '',
          category: fullDoc.category || 'General',
        }));

        lastSavedRightRef.current = {
          title: fullDoc.title,
          content: fullDoc.content || '',
          category: fullDoc.category || 'General',
        };
      }
    } catch (error) {
      console.error('Failed to load document in right pane:', error);
    }
  }

  function handleRightTabClose(tabId) {
    setRightPane(prev => {
      const newTabs = prev.openTabs.filter(t => t.id !== tabId);
      // If closing active tab in right pane
      if (prev.currentDocument?.id === tabId) {
        if (newTabs.length > 0) {
          // Switch to last tab (just switch, don't move)
          handleRightTabClick({ id: newTabs[newTabs.length - 1].id });
        } else {
          // Close split view
          setSplitViewEnabled(false);
          return {
            currentDocument: null,
            title: '',
            content: '',
            category: 'General',
            openTabs: [],
          };
        }
      }
      return { ...prev, openTabs: newTabs };
    });
  }

  // Auto-save (left pane)
  // --- Files: saving, conflicts, changes made by other apps ---------------------------------------------------
  // A file's save writes its TEXT only: its name and its folder change by Rename and Move, never by a save.
  // Resolves true when the text is on disk (or there was nothing to save) and false when it is NOT: the file
  // changed or went on disk since the editor read it - nothing is overwritten, the pane's conflict notice asks
  // (Keep mine / Reload theirs) - or the write failed.
  const saveFailureRef = useRef({ message: '', at: 0 });
  // A record of the Local Database that could not be written. The database's update answers null then (and logs),
  // and the page went on as if the text were saved - which is how a document or a sheet too large to be stored
  // was lost without a word: the browser's database keeps one value of about 127 MB at most ("The serialized
  // keys and/or value are too large"), and a sheet of a million rows and more can pass it. Now a save that was
  // not written is not counted as saved, and it is said (once, not once per attempt - the autosave tries again
  // with every change). The text stays in the editor. Answers true when the record was written.
  function recordSaved(doc, result, body = '') {
    if (result !== null && result !== undefined) return true;
    const error = doc ? takeUpdateFailure(doc.id) : null;
    if (!error) return true;   // (no failure: the record is gone - a document deleted meanwhile, as before)
    const text = `${error.name || ''} ${error.message || ''} ${error.inner?.message || ''}`;
    const now = Date.now();
    if (saveFailureRef.current.message === text && now - saveFailureRef.current.at <= 30000) return false;
    saveFailureRef.current = { message: text, at: now };
    // (a text past the limit: the database says "too large" - or, in a transaction it gave up, nothing but "UnknownError")
    const tooLarge = /too large|quota/i.test(text) || (typeof body === 'string' && body.length >= 60 * 1024 * 1024 && /UnknownError|AbortError|DataCloneError/.test(text));
    const what = isSheetDocument(doc) ? 'sheet' : 'document';
    const name = doc.title ? `"${doc.title}"` : `This ${what}`;
    addNotification({
      type: 'error', title: 'Save Failed',
      message: tooLarge
        ? `${name} is too large to be saved in the Local Database: one ${what} can hold about 127 MB there. Your changes are still in the editor - make the ${what} smaller, or split it, and it is saved again.`
        : `${name} could not be saved in the Local Database: ${error.message || error.name || 'the database refused it'}. Your changes are still in the editor.`,
    });
    return false;
  }
  async function saveFilePane(pane) {
    const isLeft = pane === 'left';
    const doc = isLeft ? currentDocumentRef.current : rightPaneRef.current?.currentDocument;
    if (!doc) return true;
    settleSheet(pane);   // (a large sheet: the text of its last change)
    const text = isLeft ? leftPaneTextRef.current.content : rightPaneRef.current.content;
    const last = isLeft ? lastSavedRef : lastSavedRightRef;
    if (text === last.current.content) return true;
    if (fileConflictsRef.current[doc.id]) return false;
    // (the write is asynchronous - the main process does it - and never holds the editor; a big file's takes
    // a moment, and the status bar says "Saving..." while it does)
    const slow = setTimeout(() => setFileSaving(true), 400);
    try {
      await updateDocument(doc.id, { content: text });
      savedTextRef.current.set(doc.id, text);
      // (the pane may have moved on to another tab while the write was on its way: only its own file's mark moves)
      if ((isLeft ? currentDocumentRef.current : rightPaneRef.current?.currentDocument)?.id === doc.id) last.current = { ...last.current, content: text };
      setSavedTick((n) => n + 1);
      return true;
    } catch (error) {
      if (error instanceof FsConflictError) {
        setFileConflicts((prev) => ({ ...prev, [doc.id]: { deleted: error.deleted, ...(error.deleted && prev[doc.id]?.trashed ? { trashed: true } : {}) } }));   // (a file this app trashed stays "moved to the trash")
        return false;
      }
      console.error('Failed to save file:', error);
      // (the autosave retries with every edit: say it once, not once per keystroke)
      const now = Date.now();
      if (saveFailureRef.current.message !== error.message || now - saveFailureRef.current.at > 30000) {
        saveFailureRef.current = { message: error.message, at: now };
        addNotification({ type: 'error', title: 'Save Failed', message: error.message || 'The file could not be saved.' });
      }
      return false;
    } finally {
      clearTimeout(slow);
      setFileSaving(false);
    }
  }
  // --- Files: unsaved edits ------------------------------------------------------------------------------------
  /** Does this pane hold edits of a file that are not on disk? */
  const paneIsDirty = (pane) => {
    const doc = pane === 'left' ? currentDocumentRef.current : rightPaneRef.current?.currentDocument;
    if (!doc || !isFsId(doc.id)) return false;
    if (pendingSheets.has(`${pane}:${doc.id}`)) return true;   // (a large sheet's change, its text not written yet)
    const text = pane === 'left' ? leftPaneTextRef.current.content : rightPaneRef.current.content;
    return text !== (pane === 'left' ? lastSavedRef : lastSavedRightRef).current.content;
  };
  /** Save / Don't Save / Cancel for these files: resolves 'save' | 'discard' | 'cancel'. */
  const askUnsaved = (names, operation = null) => new Promise((resolve) => setUnsavedPrompt({ names, operation, resolve }));
  // --- a file by its id, wherever its unsaved text is: in a pane, or in its tab's background buffer ---
  const paneOfFile = (id) => (currentDocumentRef.current?.id === id ? 'left' : rightPaneRef.current?.currentDocument?.id === id ? 'right' : null);
  const fileIsDirty = (id) => { const pane = paneOfFile(id); return pane ? paneIsDirty(pane) : hasBuffer(id); };
  /** Every file with unsaved text: the panes' and the background tabs'. */
  const dirtyFileIds = () => Array.from(new Set([
    ...['left', 'right'].filter(paneIsDirty).map((pane) => (pane === 'left' ? currentDocumentRef.current : rightPaneRef.current.currentDocument).id),
    ...dirtyBufferIds(),
  ]));
  /** The Auto save rule of a file's tab (its size decides, as for the pane's file). */
  const ruleOfFile = (id) => {
    const pane = paneOfFile(id);
    if (pane) return fileRuleRef.current[pane];
    const buffer = getBuffer(id);
    return buffer ? effectiveRule(filesAutoSaveRef.current, linesOfText(id, buffer.content)) : null;
  };
  /** Write a file's unsaved text. true: it is on disk. false: it is not (changed outside: its notice asks; or the write failed). */
  async function saveFileNow(id) {
    const pane = paneOfFile(id);
    if (pane) return (await saveFilePane(pane)) === true;
    try {
      const text = getBuffer(id)?.content;
      const ok = await saveBuffer(id);
      if (ok) { if (typeof text === 'string') savedTextRef.current.set(id, text); pendingBaselineRef.current.delete(id); } else {
        const conflict = getBuffer(id)?.conflict;
        setFileConflicts((prev) => ({ ...prev, [id]: { deleted: !!conflict?.deleted } }));
        if (!conflict?.deleted) setModifiedFiles((prev) => new Set(prev).add(id));
      }
      return ok;
    } catch (error) {
      console.error('Failed to save file:', error);
      addNotification({ type: 'error', title: 'Save Failed', message: error.message || 'The file could not be saved.' });
      return false;
    }
  }
  /** Give up a file's unsaved text: the pane shows the file as it is on disk again; a background tab's buffer goes. */
  async function discardFileNow(id) {
    const pane = paneOfFile(id);
    if (pane) await revertFilePane(pane); else dropBuffer(id);
    pendingBaselineRef.current.delete(id);
    forgetEditorState(id);
    clearFileConflict(id);
  }
  /**
   * Files are about to be closed or operated on: what is unsaved in them is settled first. Answers true when
   * the caller may go on.
   *   - closing (no `operation`): a file whose Auto save rule writes on its own (after a delay, on focus change)
   *     is saved now; the others are asked about once - Save / Don't Save / Cancel.
   *   - a file operation (`operation`: 'rename' | 'move' | 'duplicate' | 'delete'): always asked, once for all
   *     the files concerned - Save and continue / Discard changes and continue / Cancel. Nothing is saved silently.
   */
  async function settleUnsavedFiles(ids, { operation = null } = {}) {
    const dirty = Array.from(new Set(ids)).filter((id) => isFsId(id) && fileIsDirty(id));
    if (!dirty.length) return true;
    let ask = dirty;
    if (!operation) {
      ask = [];
      for (const id of dirty) {
        const rule = ruleOfFile(id);
        if ((!rule || rule.mode === 'afterDelay' || rule.mode === 'onFocusChange') && !fileConflictsRef.current[id]) { if (!(await saveFileNow(id))) return false; } else ask.push(id);
      }
      if (!ask.length) return true;
    }
    const answer = await askUnsaved(ask.map((id) => fsPathOf(id)), operation);
    if (answer === 'cancel') return false;
    for (const id of ask) {
      if (answer === 'save') { if (!(await saveFileNow(id))) return false; } else await discardFileNow(id);
    }
    setSavedTick((n) => n + 1);
    return true;
  }
  /** The dirty files a file operation on these tree items concerns (a folder: every file below it). */
  const dirtyFilesOf = (items) => dirtyFileIds().filter((id) => items.some((i) => (i.kind === 'folder' ? fsPathOf(id).startsWith(`${i.path}/`) : fsPathOf(id) === i.path)));
  /** Give up what a pane typed into its file: the editor shows the file as it is on disk again. */
  const revertFilePane = async (pane) => {
    const doc = pane === 'left' ? currentDocumentRef.current : rightPaneRef.current?.currentDocument;
    if (!doc) return;
    try { const fresh = await getStoredDocument(doc.id); if (fresh) applyFileText(fresh); else discardFileEdits(doc.id); } catch { discardFileEdits(doc.id); }
    setSavedTick((n) => n + 1);
  };
  /**
   * A pane is about to move on to another tab. A rule that saves on its own - after a delay, on focus change -
   * saves now. Whatever is not written (Auto save Off or On window change, a file that changed outside, a write
   * that failed) is NOT asked about and not lost: it stays as the tab's buffer (see the effects above), the tab
   * keeps its "M", and it is all there when the tab is shown again. Always answers true: a tab switch never waits.
   */
  const leaveFilePane = async (pane) => {
    if (!paneIsDirty(pane)) return true;
    const rule = fileRuleRef.current[pane];
    if (!rule || rule.mode === 'afterDelay' || rule.mode === 'onFocusChange') await saveFilePane(pane);
    return true;
  };
  /** Save: the file (or document) of the pane the user is in. Save All: both panes. Whatever the mode. */
  const saveActivePane = async () => {
    const inRight = !!document.activeElement?.closest?.('[data-testid="documents-pane-right"]') || (activePane === 'right' && !!rightPaneRef.current?.currentDocument);
    const doc = inRight ? rightPaneRef.current?.currentDocument : currentDocumentRef.current;
    if (!doc) return;
    if (isFsId(doc.id)) { if (await saveFilePane(inRight ? 'right' : 'left')) showStatusMessage(`Saved ${middleEllipsis(nameOf(fsPathOf(doc.id)), 32)}`); }
    else if (inRight) await saveRightPaneDocument(); else await saveCurrentDocument();
  };
  const saveAllPanes = async () => {
    const left = await saveFilePaneIfFile('left');
    const right = await saveFilePaneIfFile('right');
    // (and every tab that holds unsaved text in the background)
    let buffersSaved = true;
    for (const id of dirtyBufferIds()) { if (!(await saveFileNow(id))) buffersSaved = false; }
    const all = left !== false && right !== false && buffersSaved;
    showStatusMessage(all ? 'All files saved' : 'Some files could not be saved');
    return all;
  };
  /** Every file tab may close (asked once for all of them): the Files section is closing, the folder changing. */
  const leaveAllFilePanes = () => settleUnsavedFiles(dirtyFileIds());

  const saveFilePaneIfFile = async (pane) => {
    const doc = pane === 'left' ? currentDocumentRef.current : rightPaneRef.current?.currentDocument;
    return doc && isFsId(doc.id) ? saveFilePane(pane) : true;
  };
  // Run (the Run panel) saves the file first, whatever the Auto save mode - Off and the size tiers included: what
  // runs is what the editor shows. That is the text of the pane the file is in, or - for a file whose tab is
  // open but not shown - its tab's unsaved buffer. A save that fails (the file changed on disk: its notice asks)
  // means nothing is run.
  const saveBeforeRunRef = useRef(null);
  useEffect(() => {
    saveBeforeRunRef.current = async (path) => {
      const id = fsIdOf(path);
      if (!paneOfFile(id) && !hasBuffer(id)) return true;   // (not open, or nothing unsaved: the file on disk is it)
      return saveFileNow(id);
    };
  });
  useEffect(() => setRunSaver((path) => (saveBeforeRunRef.current ? saveBeforeRunRef.current(path) : true)), []);

  /** The file's text as it is on disk, into every pane that shows the file (the editors keep their place). */
  function applyFileText(fresh) {
    if (currentDocumentRef.current?.id === fresh.id) {
      setContent(fresh.content);
      lastSavedRef.current = { ...lastSavedRef.current, content: fresh.content };
    }
    if (rightPaneRef.current?.currentDocument?.id === fresh.id) {
      lastSavedRightRef.current = { ...lastSavedRightRef.current, content: fresh.content };
      setRightPane((prev) => (prev.currentDocument?.id === fresh.id ? { ...prev, content: fresh.content } : prev));
    }
    rememberFileInfo(fresh);
  }
  /** Give up what a pane typed into a file (it is being closed or deleted): the next save has nothing to write. */
  function discardFileEdits(id) {
    settleSheet('left'); settleSheet('right');
    if (currentDocumentRef.current?.id === id) lastSavedRef.current = { ...lastSavedRef.current, content: leftPaneTextRef.current.content };
    if (rightPaneRef.current?.currentDocument?.id === id) lastSavedRightRef.current = { ...lastSavedRightRef.current, content: rightPaneRef.current.content };
  }

  // The answer to a conflict notice. 'mine': the editor's text is written over the file. 'theirs': the file's
  // text replaces the editor's (a file that was deleted: its tab closes).
  async function resolveFileConflict(pane, choice) {
    const isLeft = pane === 'left';
    const doc = isLeft ? currentDocumentRef.current : rightPaneRef.current?.currentDocument;
    if (!doc || !fileConflictsRef.current[doc.id]) return;
    try {
      if (choice === 'mine') {
        settleSheet(pane);
        const text = isLeft ? leftPaneTextRef.current.content : rightPaneRef.current.content;
        await updateDocument(doc.id, { content: text }, { force: true });
        const last = isLeft ? lastSavedRef : lastSavedRightRef;
        last.current = { ...last.current, content: text };
      } else {
        const fresh = await getStoredDocument(doc.id);
        if (fresh) {
          applyFileText(fresh);
        } else {
          discardFileEdits(doc.id);
          const { [doc.id]: _answered, ...others } = fileConflictsRef.current;
          fileConflictsRef.current = others;
          if (isLeft) handleTabClose(doc.id); else handleRightTabClose(doc.id);
        }
      }
      clearFileConflict(doc.id);
      clearModified(doc.id);
      setSavedTick((n) => n + 1);   // (the pane's text is the file's again: its "M" goes)
      if (unavailableFilesRef.current.has(doc.id)) { const next = new Set(unavailableFilesRef.current); next.delete(doc.id); unavailableFilesRef.current = next; setUnavailableFiles(next); }
      await refreshFiles();
    } catch (error) {
      console.error('Failed to resolve the file conflict:', error);
      addNotification({ type: 'error', title: 'Save Failed', message: error.message || 'The file could not be written.' });
    }
  }

  // Another app changed files of the folder (the main process' watcher, debounced). An open file whose text on
  // disk is not what the editor last read or wrote: reloaded in place when the editor holds nothing unsaved,
  // else a conflict notice (neither side is overwritten). The tree is read again, files changed elsewhere get
  // their "M", and the status bar says how many changed. A change this app made itself is recognised - an open
  // file by its content, the others by having just been written here - and is not reported.
  /** The files that are open in a tab, as documents (what follows a folder that is renamed or moved; the tab that takes over). */
  const openFileDocs = () => Array.from(new Set([...openTabsRef.current, ...(rightPaneRef.current?.openTabs || [])].map((t) => t.id).filter(isFsId)), fsDocumentOf);

  async function handleFilesChangedOutside(change) {
    const paths = Array.isArray(change?.paths) ? change.paths : [];
    let changed = 0;
    let reloaded = 0;
    const seen = new Set();
    const panes = [['left', currentDocumentRef.current], ['right', rightPaneRef.current?.currentDocument]];
    for (const [pane, doc] of panes) {
      if (!doc || !isFsId(doc.id) || seen.has(doc.id)) continue;
      seen.add(doc.id);
      if (fileConflictsRef.current[doc.id]) continue;   // already asked
      const disk = await diskVersionOf(doc.id);
      if (disk === knownVersionOf(doc.id)) continue;
      changed += 1;
      const dirty = pane === 'left' ? leftPaneHasUnsavedEdits() : rightPaneHasUnsavedEdits(rightPaneRef.current);
      if (disk === null || dirty) {
        if (disk === null) markUnavailable([doc.id]);
        setFileConflicts((prev) => ({ ...prev, [doc.id]: { deleted: disk === null, ...(disk === null && prev[doc.id]?.trashed ? { trashed: true } : {}) } }));
        if (disk !== null) setModifiedFiles((prev) => new Set(prev).add(doc.id));
        continue;
      }
      try {
        const fresh = await getStoredDocument(doc.id);
        if (fresh) { applyFileText(fresh); reloaded += 1; }
      } catch (error) {
        console.error('Failed to reload the file:', error);
      }
    }
    // a tab that holds unsaved text in the background, whose file changed (or went) on disk: a conflict - its "M"
    // says so, and the notice asks when the tab is shown. Nothing is overwritten on either side.
    for (const id of dirtyBufferIds()) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (fileConflictsRef.current[id]) continue;
      const disk = await diskVersionOf(id);
      if (disk === knownVersionOf(id)) continue;
      changed += 1;
      markBufferConflict(id, { deleted: disk === null });
      setFileConflicts((prev) => ({ ...prev, [id]: { deleted: disk === null } }));
      if (disk === null) markUnavailable([id]); else setModifiedFiles((prev) => new Set(prev).add(id));
    }
    await refreshFiles();
    const marked = [];
    // ("M": a file that changed outside and is not shown in a pane - open in a tab or not - until it is opened)
    for (const path of paths) {
      const id = fsIdOf(path);
      if (seen.has(id) || wasOwnChange(path)) continue;
      // (removed: its tab says so. A Markdown file is asked of the disk; any other file is there when its folder lists it)
      const stillThere = isMarkdownPath(path) ? (await diskVersionOf(id).catch(() => null)) !== null : filesRef.current.documents.some((d) => d.id === id);
      if (!stillThere) continue;
      seen.add(id);
      changed += 1;
      marked.push(id);
    }
    if (marked.length) setModifiedFiles((prev) => { const next = new Set(prev); for (const id of marked) next.add(id); return next; });
    if (changed) showStatusMessage(outsideChangeMessage(changed, reloaded));
  }
  const filesChangedRef = useRef(null);
  useEffect(() => { filesChangedRef.current = handleFilesChangedOutside; });
  useEffect(() => {
    if (!fsAvailable) return undefined;
    return onFsChanged((change) => { filesChangedRef.current?.(change)?.catch((error) => console.error('[Files] outside change:', error)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- subscribed once; the handler is read through its ref
  }, []);

  // A rename or a move changed files' ids (an id is the path): every tab, pane and marker follows.
  function applyMovedFiles(pairs) {
    if (!pairs || pairs.length === 0) return;
    const to = new Map(pairs.map((pair) => [pair.from, pair.to]));
    const moveTab = (tab) => (to.has(tab.id) ? { ...tab, id: to.get(tab.id), title: nameOf(fsPathOf(to.get(tab.id))), category: folderOf(fsPathOf(to.get(tab.id))) || 'General' } : tab);
    const moveDoc = (doc) => {
      if (!doc || !to.has(doc.id)) return doc;
      const path = fsPathOf(to.get(doc.id));
      return { ...doc, id: to.get(doc.id), path, title: nameOf(path), category: folderOf(path) };
    };
    setOpenTabs((prev) => prev.map(moveTab));
    const current = currentDocumentRef.current;
    if (current && to.has(current.id)) {
      const moved = moveDoc(current);
      setCurrentDocument(moved);
      setCurrentDocumentId(moved.id);
      setTitle(moved.title);
      setCategory(moved.category || 'General');
      lastSavedRef.current = { ...lastSavedRef.current, title: moved.title, category: moved.category || 'General' };
    }
    const right = rightPaneRef.current?.currentDocument;
    const rightMoved = right && to.has(right.id) ? moveDoc(right) : null;
    if (rightMoved) lastSavedRightRef.current = { ...lastSavedRightRef.current, title: rightMoved.title, category: rightMoved.category || 'General' };
    setRightPane((prev) => {
      const moved = prev.currentDocument && to.has(prev.currentDocument.id) ? moveDoc(prev.currentDocument) : null;
      return {
        ...prev,
        openTabs: prev.openTabs.map(moveTab),
        ...(moved ? { currentDocument: moved, title: moved.title, category: moved.category || 'General' } : {}),
      };
    });
    const rekey = (object) => Object.fromEntries(Object.entries(object).map(([id, value]) => [to.get(id) || id, value]));
    setFileConflicts(rekey);
    setFileInfo(rekey);
    rekeyFileBuffers(pairs);
    rekeyAudio(pairs);
    for (const pair of pairs) {
      if (savedTextRef.current.has(pair.from)) { savedTextRef.current.set(pair.to, savedTextRef.current.get(pair.from)); savedTextRef.current.delete(pair.from); }
      for (const pane of ['left', 'right']) { const snap = paneSnapshotRef.current[pane]; if (snap && snap.id === pair.from) snap.id = pair.to; }
    }
    setModifiedFiles((prev) => new Set(Array.from(prev, (id) => to.get(id) || id)));
  }

  // --- Files: folders ------------------------------------------------------------------------------------------
  async function handleCreateFolder(parent, name) {
    const created = await createFsFolder(parent, name);   // a refusal (the name exists) is shown by the dialog
    await refreshFiles();
    return created;
  }
  // --- Files: the selection's actions ---------------------------------------------------------------------------
  // `items`: [{ kind: 'file' | 'folder', path }], none inside another (the sidebar passes the top-level ones).
  /**
   * Move the selection into `target` ('' = the top level), one item after another. Nothing is ever replaced: an
   * item whose name is taken there, or a folder asked to move into itself, is left where it is and reported -
   * each by name, with the reason - while the others move.
   */
  async function handleBulkFilesMove(items, target) {
    const failed = [];
    let moved = 0;
    if (!(await settleUnsavedFiles(dirtyFilesOf(items), { operation: 'move' }))) return { moved, failed: items.map((i) => ({ ...i, key: `${i.kind}:${i.path}` })), cancelled: true };   // (cancelled: the selection stays)
    for (const item of items) {
      const key = `${item.kind}:${item.path}`;
      try {
        if (item.kind === 'folder' && (target === item.path || target.startsWith(`${item.path}/`))) throw new Error('A folder cannot be moved into itself.');
        if (folderOf(item.path) === (target || '')) { moved += 1; continue; }   // already there
        if (item.kind === 'folder') applyMovedFiles(await moveFsFolder(item.path, target || '', openFileDocs()));
        else applyMovedFiles((await updateDocumentCategory(fsIdOf(item.path), target || '')).moved);
        moved += 1;
        await refreshFiles();
      } catch (error) {
        failed.push({ ...item, key, reason: error.message || 'It could not be moved.' });
      }
    }
    await refreshFiles();
    const where = target ? `"${middleEllipsis(target, 32)}"` : 'the top level';
    if (failed.length) {
      addNotification({ type: 'error', title: `${failed.length} of ${items.length} not moved`, message: failed.map((f) => `${nameOf(f.path)}: ${f.reason}`).join('\n') });
      showStatusMessage(`${moved} moved to ${where} · ${failed.length} not moved: ${failed.map((f) => middleEllipsis(nameOf(f.path), 24)).join(', ')}`);
    } else {
      showStatusMessage(`${moved} moved to ${where}`);
    }
    return { moved, failed };
  }
  /** The selection to the system trash (files and folders, a folder with what is in it); open files' tabs are kept, marked unavailable. */
  async function handleBulkFilesDelete(items) {
    const failed = [];
    let trashed = 0;
    if (!(await settleUnsavedFiles(dirtyFilesOf(items), { operation: 'delete' }))) return;
    const gone = (id) => isFsId(id) && items.some((i) => (i.kind === 'folder' ? fsPathOf(id).startsWith(`${i.path}/`) : fsPathOf(id) === i.path));
    const open = [...openTabsRef.current, ...(rightPaneRef.current?.openTabs || [])].map((t) => t.id).filter(gone);
    for (const item of items) {
      try {
        if (item.kind === 'folder') await deleteFsFolder(item.path); else await deleteFsDocument(fsIdOf(item.path));
        trashed += 1;
      } catch (error) {
        failed.push({ ...item, reason: error.message || 'It could not be moved to the trash.' });
      }
    }
    const stillThere = new Set(failed.map((f) => f.path));
    const closed = open.filter((id) => !failed.some((f) => (f.kind === 'folder' ? fsPathOf(id).startsWith(`${f.path}/`) : stillThere.has(fsPathOf(id)))));
    if (closed.length) {
      markUnavailable(closed);
      const shown = [currentDocumentRef.current?.id, rightPaneRef.current?.currentDocument?.id].filter((id) => id && closed.includes(id));
      if (shown.length) setFileConflicts((prev) => ({ ...prev, ...Object.fromEntries(shown.map((id) => [id, { deleted: true, trashed: true }])) }));
    }
    await refreshFiles();
    if (failed.length) addNotification({ type: 'error', title: `${failed.length} of ${items.length} not deleted`, message: failed.map((f) => `${nameOf(f.path)}: ${f.reason}`).join('\n') });
    showStatusMessage(failed.length ? `${trashed} moved to the trash · ${failed.length} not deleted` : `${trashed} moved to the trash`);
  }

  async function handleRenameFolder(folder, newName) {
    if (!newName || !newName.trim() || newName.trim() === nameOf(folder)) return;
    try {
      // what is typed in an open file of the folder is saved under its old path first
      if (!(await settleUnsavedFiles(dirtyFilesOf([{ kind: 'folder', path: folder }]), { operation: 'rename' }))) return;
      applyMovedFiles(await renameFsFolder(folder, newName, openFileDocs()));
      const listing = await refreshFiles();
      // (where the folder is now, for the tree's selection)
      const parent = folderOf(folder);
      return listing.folders.find((f) => folderOf(f) === parent && f.toLowerCase() === `${parent ? `${parent}/` : ''}${newName.trim()}`.toLowerCase()) || null;
    } catch (error) {
      addNotification({ type: 'error', title: 'Rename Failed', message: error.message || 'The folder could not be renamed.' });
    }
  }
  async function handleDeleteFolder(folder) {
    try {
      const inside = (id) => isFsId(id) && fsPathOf(id).startsWith(`${folder}/`);
      // What is typed in an open file of the folder is saved first, so the copy in the trash is complete. The
      // files' tabs are then KEPT, marked unavailable (and the open one says where its file went): nothing
      // disappears without a word, and the folder can be restored from the trash.
      if (!(await settleUnsavedFiles(dirtyFilesOf([{ kind: 'folder', path: folder }]), { operation: 'delete' }))) return;
      const open = [...openTabsRef.current, ...(rightPaneRef.current?.openTabs || [])].map((t) => t.id).filter(inside);
      await deleteFsFolder(folder);
      if (open.length) {
        markUnavailable(open);
        const shown = [currentDocumentRef.current?.id, rightPaneRef.current?.currentDocument?.id].filter((id) => id && inside(id));
        if (shown.length) setFileConflicts((prev) => ({ ...prev, ...Object.fromEntries(shown.map((id) => [id, { deleted: true, trashed: true }])) }));
      }
      await refreshFiles();
    } catch (error) {
      addNotification({ type: 'error', title: 'Delete Failed', message: error.message || 'The folder could not be moved to the trash.' });
    }
  }

  // --- Files: showing and hiding the section -------------------------------------------------------------------
  // Hiding is only the view: what is typed is saved first, the files' tabs close, the folder stays as it is and
  // is remembered. (A file with a conflict waiting for an answer keeps the section open until it is answered.)
  async function closeFilesSection() {
    // (unsaved files are saved - or asked about, when Auto save would not write them - before the section goes)
    if (!(await leaveAllFilePanes())) return;
    const leftTabs = openTabsRef.current.filter((t) => !isFsId(t.id));
    const leftWasFile = isFsId(currentDocumentRef.current?.id);
    setOpenTabs(leftTabs);
    if (leftWasFile) {
      if (leftTabs.length > 0) await handleSelectDocument({ id: leftTabs[leftTabs.length - 1].id });
      else { setCurrentDocument(null); setCurrentDocumentId(null); setTitle(''); setContent(''); setCategory('General'); }
    }
    const rightNow = rightPaneRef.current;
    if (rightNow) {
      const rightTabs = rightNow.openTabs.filter((t) => !isFsId(t.id));
      if (isFsId(rightNow.currentDocument?.id)) {
        const next = rightTabs.length > 0 ? await getDocument(rightTabs[rightTabs.length - 1].id) : null;
        if (next) lastSavedRightRef.current = { title: next.title, content: next.content || '', category: next.category || 'General' };
        setRightPane(next
          ? { currentDocument: next, title: next.title, content: next.content || '', category: next.category || 'General', openTabs: rightTabs }
          : { currentDocument: null, title: '', content: '', category: 'General', openTabs: rightTabs });
        if (rightTabs.length === 0) setSplitViewEnabled(false);
      } else if (rightTabs.length !== rightNow.openTabs.length) {
        setRightPane((prev) => ({ ...prev, openTabs: prev.openTabs.filter((t) => !isFsId(t.id)) }));
      }
    }
    setFileConflicts({});
    setModifiedFiles(new Set());
    keepOnlyFiles([]);   // (no file tab is left: nothing of them is kept)
    try { await closeFsLibrary(); } catch (error) { console.error('Failed to hide Files:', error); }
  }
  async function toggleFilesSection() {
    const state = fsRef.current;
    if (state.visible) { await closeFilesSection(); return; }
    if (state.root && !state.missing) {
      try { await openFsLibrary({ watch: state.watch }); return; } catch (error) {
        console.error('Failed to show Files:', error);
        // (a server's folder is not chosen: say why it cannot be shown - the runner is not reachable, for one)
        if (state.remote) { addNotification({ type: 'error', title: 'Files', message: error.message || 'Your folder on the server could not be opened.' }); return; }
      }
    }
    if (state.remote) return;
    setFolderDialogOpen(true);
  }
  // What the View submenu and the Files section's own menu act through
  const storage = {
    available: fsAvailable,
    fs,
    notes: { count: documents.length, categories: categories.length },
    files: { count: files.documents.length, folders: files.folders.length },
    // every folder of the library (Move to Folder's targets) and what paths hold (a delete confirmation's counts):
    // asked of the main process when they are needed - the tree itself lists only the open folders
    listFolders: () => listFsFolders().catch(() => []),
    refresh: () => refreshFiles(),   // (something came back from the Trash: the tree is read again)
    countPaths: (paths) => countFsPaths(paths).catch(() => null),
    usage: fsUsage,   // (the same function every time: the Files menu asks once per opening)
    toggleFiles: toggleFilesSection,
    chooseFolder: () => { if (!fsRef.current.remote) setFolderDialogOpen(true); },
    reveal: async (library, target = '') => {
      try {
        if (library === LIBRARY_FS) await revealInFileManager(target);
        else await window.electronAPI?.openDataFolder?.();
      } catch (error) {
        addNotification({ type: 'error', title: 'Reveal Failed', message: error.message || 'The location could not be opened.' });
      }
    },
    // (the desktop app: where Delete put things - the system's Trash, in the file manager)
    openTrash: async () => {
      try { await openSystemTrash(); } catch (error) {
        addNotification({ type: 'error', title: 'Trash Not Opened', message: error.message || 'The Trash could not be opened.' });
      }
    },
  };

  async function handleAutoSave() {
    // Use ref to get latest currentDocument value
    const doc = currentDocumentRef.current;
    if (!doc) return;
    if (isFsId(doc.id)) { await saveFilePane('left'); return; }

    // Check what changed
    const titleChanged = title !== lastSavedRef.current.title;
    const contentChanged = content !== lastSavedRef.current.content;
    const categoryChanged = category !== lastSavedRef.current.category;

    if (!titleChanged && !contentChanged && !categoryChanged) return;

    // When the document has live Yjs sync (inCloud + cloudDocumentId), the
    // BODY is owned by the Yjs channel: DocumentEditor routes body typing
    // through yjs.updateContent (which persists to IndexedDB itself) and
    // never updates the React `content` state, so `content` here can be
    // stale (frozen at doc-open time). Don't write it back over the
    // Yjs-fresh IndexedDB copy, and don't upload a full snapshot unless the
    // title/category - which do NOT travel over Yjs - actually changed.
    // (never a Sheet: a shared sheet has no live channel - its whole text is saved here and uploaded below, like
    // a document's first share)
    const yjsLive = !!(doc.inCloud && doc.cloudDocumentId) && !isSheetDocument(doc);

    if (yjsLive && !titleChanged && !categoryChanged) {
      lastSavedRef.current = { title, content, category };
      return;
    }

    try {
      const written = await updateDocument(doc.id, {
        title: title || 'Untitled',
        category,
        // Yjs-live docs: leave `content` to the Yjs observer (partial
        // updates merge, so the stored body is untouched)
        ...(yjsLive ? {} : { content }),
      });
      if (!recordSaved(doc, written, content)) return;

      lastSavedRef.current = { title, content, category };

      // Update tab title and category
      setOpenTabs(prev =>
        prev.map(tab =>
          tab.id === doc.id ? { ...tab, title, category } : tab
        )
      );

      // Note: Don't call loadDocuments() here - it causes infinite loop because
      // updating currentDocument triggers this useEffect again
      // Documents list will be refreshed when needed (e.g., on cloud sync events)

      // Auto-sync to cloud if document is in cloud and user has write permissions
      if (doc.inCloud) {
        const hasWritePermission = await isDocumentOwner(doc);
        if (hasWritePermission) {
          try {
            // Get the latest version of the document (for Yjs-live docs this
            // carries the Yjs-fresh body, so the snapshot is never stale)
            const latestDoc = await getDocument(doc.id);
            if (latestDoc) {
              console.log('[AutoSave] Syncing to cloud:', latestDoc.title);
              await uploadDocumentToCentral(latestDoc);
              console.log('[AutoSave] ✓ Cloud sync successful');
              // If this upload just assigned the document its cloudDocumentId
              // (first cloud write happened via autosave), merge the new
              // cloud metadata into the open editor state - same pattern as
              // the explicit "Upload to Cloud" path - so live Yjs sync
              // engages and later body typing stops re-uploading full
              // snapshots on every debounce.
              if (!doc.cloudDocumentId) {
                const uploadedDoc = await getDocument(doc.id);
                if (uploadedDoc?.cloudDocumentId) {
                  handleCloudUploadSuccess(uploadedDoc);
                }
              }
            }
          } catch (error) {
            console.error('[AutoSave] Cloud sync failed:', error);
            // Don't show notification for auto-sync failures to avoid spam
          }
        }
      }
    } catch (error) {
      console.error('Failed to save document:', error);
    }
  }

  // Save current document if there are unsaved changes
  async function saveCurrentDocument() {
    // Use ref to get latest currentDocument value
    const doc = currentDocumentRef.current;
    if (!doc) return;
    // (a large sheet: the text of its last change, which this render's `content` does not have yet)
    const settled = settleSheet('left');
    if (isFsId(doc.id)) return leaveFilePane('left');   // false: the pane stays (a conflict notice is up, or "Cancel")
    const body = settled === null ? content : settled;

    // Check if anything changed
    const hasChanges =
      title !== lastSavedRef.current.title ||
      body !== lastSavedRef.current.content ||
      category !== lastSavedRef.current.category;

    if (!hasChanges) return;

    try {
      const written = await updateDocument(doc.id, {
        title: title || 'Untitled',
        category,
        // Yjs-live docs: `content` state can be stale (body is owned by the
        // Yjs channel, which persists to IndexedDB itself) - don't write it
        // back over the Yjs-fresh copy. See handleAutoSave.
        ...((doc.inCloud && doc.cloudDocumentId && !isSheetDocument(doc)) ? {} : { content: body }),
      });
      if (!recordSaved(doc, written, body)) return;

      lastSavedRef.current = { title, content: body, category };

      // Update tab title and category
      setOpenTabs(prev =>
        prev.map(tab =>
          tab.id === doc.id ? { ...tab, title, category } : tab
        )
      );

      // Note: Don't call loadDocuments() here - documents list will be refreshed when needed
    } catch (error) {
      console.error('Failed to save document:', error);
    }
  }

  // Auto-save (right pane)
  async function handleRightPaneAutoSave() {
    // Use ref to get latest rightPane value
    const rPane = rightPaneRef.current;
    if (!rPane || !rPane.currentDocument) return;
    if (isFsId(rPane.currentDocument.id)) { await saveFilePane('right'); return; }

    const titleChanged = rPane.title !== lastSavedRightRef.current.title;
    const contentChanged = rPane.content !== lastSavedRightRef.current.content;
    const categoryChanged = rPane.category !== lastSavedRightRef.current.category;

    if (!titleChanged && !contentChanged && !categoryChanged) return;

    // See handleAutoSave: for Yjs-live docs the body is owned by the Yjs
    // channel and `rPane.content` can be stale - only title/category edits
    // (which don't travel over Yjs) warrant a save + snapshot upload.
    const yjsLive = !!(rPane.currentDocument.inCloud && rPane.currentDocument.cloudDocumentId) && !isSheetDocument(rPane.currentDocument);

    if (yjsLive && !titleChanged && !categoryChanged) {
      lastSavedRightRef.current = {
        title: rPane.title,
        content: rPane.content,
        category: rPane.category,
      };
      return;
    }

    try {
      const written = await updateDocument(rPane.currentDocument.id, {
        title: rPane.title || 'Untitled',
        category: rPane.category,
        ...(yjsLive ? {} : { content: rPane.content }),
      });
      if (!recordSaved(rPane.currentDocument, written, rPane.content)) return;

      lastSavedRightRef.current = {
        title: rPane.title,
        content: rPane.content,
        category: rPane.category,
      };

      // Update right pane tab titles and category
      setRightPane(prev => ({
        ...prev,
        openTabs: prev.openTabs.map(tab =>
          tab.id === prev.currentDocument.id ? { ...tab, title: prev.title, category: prev.category } : tab
        ),
      }));

      // Note: Don't call loadDocuments() here - it causes infinite loop
      // Documents list will be refreshed when needed (e.g., on cloud sync events)

      // Auto-sync to cloud if document is in cloud and user has write permissions
      if (rPane.currentDocument.inCloud) {
        const hasWritePermission = await isDocumentOwner(rPane.currentDocument);
        if (hasWritePermission) {
          try {
            // Get the latest version of the document
            const latestDoc = await getDocument(rPane.currentDocument.id);
            if (latestDoc) {
              console.log('[AutoSave Right Pane] Syncing to cloud:', latestDoc.title);
              await uploadDocumentToCentral(latestDoc);
              console.log('[AutoSave Right Pane] ✓ Cloud sync successful');
              // First cloud write via autosave: feed the assigned
              // cloudDocumentId back into the open editor so Yjs engages
              // (see handleAutoSave for details).
              if (!rPane.currentDocument.cloudDocumentId) {
                const uploadedDoc = await getDocument(rPane.currentDocument.id);
                if (uploadedDoc?.cloudDocumentId) {
                  handleCloudUploadSuccess(uploadedDoc);
                }
              }
            }
          } catch (error) {
            console.error('[AutoSave Right Pane] Cloud sync failed:', error);
            // Don't show notification for auto-sync failures to avoid spam
          }
        }
      }
    } catch (error) {
      console.error('Failed to save right pane document:', error);
    }
  }

  // Save right pane document if there are unsaved changes
  async function saveRightPaneDocument() {
    // Use ref to get latest rightPane value
    settleSheet('right');   // (a large sheet: the text of its last change)
    const rPane = rightPaneRef.current;
    if (!rPane || !rPane.currentDocument) return;
    if (isFsId(rPane.currentDocument.id)) return leaveFilePane('right');   // false: the pane stays

    const hasChanges =
      rPane.title !== lastSavedRightRef.current.title ||
      rPane.content !== lastSavedRightRef.current.content ||
      rPane.category !== lastSavedRightRef.current.category;

    if (!hasChanges) return;

    try {
      const written = await updateDocument(rPane.currentDocument.id, {
        title: rPane.title || 'Untitled',
        category: rPane.category,
        // Yjs-live docs: content state can be stale - see handleAutoSave.
        ...((rPane.currentDocument.inCloud && rPane.currentDocument.cloudDocumentId && !isSheetDocument(rPane.currentDocument)) ? {} : { content: rPane.content }),
      });
      if (!recordSaved(rPane.currentDocument, written, rPane.content)) return;

      lastSavedRightRef.current = {
        title: rPane.title,
        content: rPane.content,
        category: rPane.category,
      };

      // Update right pane tab titles and category
      setRightPane(prev => ({
        ...prev,
        openTabs: prev.openTabs.map(tab =>
          tab.id === prev.currentDocument.id ? { ...tab, title: prev.title, category: prev.category } : tab
        ),
      }));

      // Refresh documents list
      await loadDocuments();
    } catch (error) {
      console.error('Failed to save right pane document:', error);
    }
  }

  // Delete document
  async function handleDeleteDocument(docId) {
    // (a file with unsaved changes: asked first - Discard just deletes it, to the trash)
    if (isFsId(docId) && !(await settleUnsavedFiles([docId], { operation: 'delete' }))) return;
    try {
      // Find next tab ID to select if current is being deleted (based on tabs, not all documents)
      let nextDocIdLeft = null;
      let nextDocIdRight = null;

      // Left pane: Find next tab in openTabs
      if (currentDocument?.id === docId) {
        const currentTabIndex = openTabs.findIndex(t => t.id === docId);
        if (currentTabIndex !== -1) {
          // Try next tab first, then previous, then null
          if (currentTabIndex < openTabs.length - 1) {
            nextDocIdLeft = openTabs[currentTabIndex + 1].id;
          } else if (currentTabIndex > 0) {
            nextDocIdLeft = openTabs[currentTabIndex - 1].id;
          }
        }
      }

      // Right pane: Find next tab in rightPane.openTabs
      if (rightPane.currentDocument?.id === docId) {
        const currentTabIndex = rightPane.openTabs.findIndex(t => t.id === docId);
        if (currentTabIndex !== -1) {
          // Try next tab first, then previous, then null
          if (currentTabIndex < rightPane.openTabs.length - 1) {
            nextDocIdRight = rightPane.openTabs[currentTabIndex + 1].id;
          } else if (currentTabIndex > 0) {
            nextDocIdRight = rightPane.openTabs[currentTabIndex - 1].id;
          }
        }
      }

      // a file goes to the system trash (what a pane typed into it is given up with it)
      if (isFsId(docId)) { discardFileEdits(docId); forgetFile(docId); clearFileConflict(docId); clearModified(docId); }
      await deleteDocument(docId);
      const notesAfter = await getDocumentsMetadata();
      setDocuments(notesAfter);
      // (the next tab may belong to either library)
      if (isFsId(docId)) await refreshFiles();
      const updatedDocs = [...notesAfter, ...openFileDocs()];

      // Remove from tabs
      setOpenTabs(prev => prev.filter(t => t.id !== docId));
      setRightPane(prev => ({
        ...prev,
        openTabs: prev.openTabs.filter(t => t.id !== docId),
      }));

      // Select next document or clear if it was deleted (left pane)
      if (currentDocument?.id === docId) {
        if (nextDocIdLeft) {
          const nextDoc = updatedDocs.find(d => d.id === nextDocIdLeft);
          if (nextDoc) {
            await handleSelectDocument(nextDoc);
          } else {
            setCurrentDocument(null);
            setCurrentDocumentId(null);
            setTitle('');
            setContent('');
            setCategory('General');
          }
        } else {
          setCurrentDocument(null);
          setCurrentDocumentId(null);
          setTitle('');
          setContent('');
          setCategory('General');
        }
      }

      // Select next document or clear if it was deleted (right pane)
      if (rightPane.currentDocument?.id === docId) {
        const remainingRightTabs = rightPane.openTabs.filter(t => t.id !== docId);

        if (nextDocIdRight) {
          // List state is metadata-only - fetch the full body for the editor
          const nextDoc = await getDocument(nextDocIdRight);
          if (nextDoc) {
            // Switch to next document
            setRightPane({
              currentDocument: nextDoc,
              title: nextDoc.title,
              content: nextDoc.content || '',
              category: nextDoc.category || 'General',
              openTabs: remainingRightTabs,
            });

            lastSavedRightRef.current = {
              title: nextDoc.title,
              content: nextDoc.content || '',
              category: nextDoc.category || 'General',
            };
          } else {
            // Next doc not found, clear right pane
            setRightPane({
              currentDocument: null,
              title: '',
              content: '',
              category: 'General',
              openTabs: remainingRightTabs,
            });
          }
        } else {
          // No next document, clear right pane
          setRightPane({
            currentDocument: null,
            title: '',
            content: '',
            category: 'General',
            openTabs: remainingRightTabs,
          });
        }

        // Close split view if no more tabs in right pane
        if (remainingRightTabs.length === 0) {
          setSplitViewEnabled(false);
        }
      }
    } catch (error) {
      console.error('Failed to delete document:', error);
      addNotification({
        type: 'error',
        title: 'Delete Failed',
        message: 'Failed to delete document.'
      });
    }
  }

  // Duplicate document
  // "Export XLSX" of a .jsheet file's menu: the workbook of all its tabs, from the file as it is in the folder
  // (it need not be open).
  async function handleExportSheetXlsx(doc) {
    try {
      const stored = await getStoredDocument(doc.id);
      if (!stored || typeof stored.content !== 'string') throw new Error('The file could not be read.');
      const { downloadSheetXlsx } = await import('../utils/sheets/exportFiles.js');
      await downloadSheetXlsx(stored.content, nameOf(fsPathOf(doc.id)));
    } catch (error) {
      console.error('Failed to export the sheet:', error);
      addNotification({ type: 'error', title: 'Export Failed', message: `Failed to export sheet to XLSX: ${error.message || error}` });
    }
  }
  async function handleDuplicateDocument(doc) {
    if (isFsId(doc.id)) {
      // a file: "Plan (Copy).md", "photo (Copy).png" beside it - copied by the file system (a free name is
      // found when that one is taken), so any file type duplicates and nothing is read into the app. A
      // Markdown copy opens; any other is just there in the tree.
      try {
        if (!(await settleUnsavedFiles([doc.id], { operation: 'duplicate' }))) return;
        const newId = await duplicateFsFile(doc.id);
        await refreshFiles();
        if (isMarkdownPath(fsPathOf(newId)) || isSheetDocument(newId)) await handleSelectDocument({ id: newId });
      } catch (error) {
        console.error('Failed to duplicate file:', error);
        addNotification({ type: 'error', title: 'Duplicate Failed', message: error.message || 'The file could not be duplicated.' });
        showStatusMessage(error.message || 'The file could not be duplicated.');
      }
      return;
    }
    try {
      const original = await getDocument(doc.id);
      if (original) {
        const newDocId = await createDocument({
          title: `${original.title} (Copy)`,
          content: original.content,
          category: original.category,
          ...(original.kind === SHEET_KIND && { kind: SHEET_KIND }),
        });

        await loadDocuments();
        await handleSelectDocument({ id: newDocId });
      }
    } catch (error) {
      console.error('Failed to duplicate document:', error);
      addNotification({
        type: 'error',
        title: 'Duplicate Failed',
        message: 'Failed to duplicate document.'
      });
    }
  }

  // Rename document
  async function handleRenameDocument(docId, newTitle, options = {}) {
    if (isFsId(docId)) {
      // a file's name IS its name: the file is renamed on disk (never over another file) and its tabs follow
      if (!newTitle || !newTitle.trim() || newTitle.trim() === nameOf(fsPathOf(docId))) return;
      try {
        if (!(await settleUnsavedFiles([docId], { operation: 'rename' }))) return;
        // (the name is used exactly as typed; `newFile`: the naming of a file just created - a bare name gets .md)
        // (a sheet stays a sheet: a name typed without an extension keeps .jsheet - one typed with another is what was typed)
        const result = await updateDocument(docId, { title: isSheetDocument(docId) ? sheetFileName(newTitle) : newTitle }, { newFile: options.newFile === true });
        applyMovedFiles(result.moved);
        await refreshFiles();
        return result.id;   // (the id is the path: where the file is now)
      } catch (error) {
        console.error('Failed to rename file:', error);
        addNotification({ type: 'error', title: 'Rename Failed', message: error.message || 'The file could not be renamed.' });
      }
      return;
    }
    try {
      await updateDocument(docId, { title: newTitle });
      await loadDocuments();

      // Update current document title if it's the one being renamed
      if (currentDocument?.id === docId) {
        setTitle(newTitle);
      }

      // Update right pane title if it's the one being renamed
      if (rightPane.currentDocument?.id === docId) {
        setRightPane(prev => ({ ...prev, title: newTitle }));
      }

      // Update tabs
      setOpenTabs(prev => prev.map(tab => tab.id === docId ? { ...tab, title: newTitle } : tab));
      setRightPane(prev => ({
        ...prev,
        openTabs: prev.openTabs.map(tab => tab.id === docId ? { ...tab, title: newTitle } : tab)
      }));
    } catch (error) {
      console.error('Failed to rename document:', error);
      addNotification({
        type: 'error',
        title: 'Rename Failed',
        message: 'Failed to rename document.'
      });
    }
  }

  // Toggle lock
  async function handleToggleLock(doc) {
    try {
      // Toggle the locked state (flip the boolean)
      const newLockedState = !doc.locked;
      await toggleDocumentLock(doc.id, newLockedState);

      // Reload documents - this will automatically refresh currentDocument
      // with the updated locked state via the metadata check in loadDocuments()
      await loadDocuments();
    } catch (error) {
      console.error('Failed to toggle lock:', error);
    }
  }

  // Preview document
  async function handlePreview(doc) {
    try {
      if (!doc || !canPreview(doc.id)) return;   // (a code file, an image, a PDF or an audio file has no preview)
      // Dispatch event to toggle preview mode for the document
      // The DocumentEditor will handle it based on documentId
      window.dispatchEvent(new CustomEvent('togglePreviewMode', {
        detail: {
          documentId: doc.id
        }
      }));
    } catch (error) {
      console.error('Failed to preview document:', error);
    }
  }

  // Rename category
  async function handleRenameCategory(oldName, newName) {
    if (!oldName || !newName || oldName === newName) return;

    try {
      await renameCategory(oldName, newName);
      await loadDocuments();

      // Update current document category if needed
      if (category === oldName) {
        setCategory(newName);
      }
    } catch (error) {
      if (error?.code === DUPLICATE_CATEGORY) {
        addNotification({
          type: 'alert',
          title: 'Duplicate Category',
          message: `Category "${newName}" already exists.`
        });
        return;
      }
      console.error('Failed to rename category:', error);
      addNotification({
        type: 'error',
        title: 'Rename Failed',
        message: 'Failed to rename category.'
      });
    }
  }

  // Load template into editor
  function handleLoadTemplate() {
    // Disabled: Templates can only be inserted via slash commands
    return;
  }

  // Update document category (for drag and drop)
  async function handleUpdateDocumentCategory(doc, newCategory) {
    if (isFsId(doc.id)) {
      // "Move to Folder": the file moves on disk (never over another file) and its tabs follow
      try {
        if (!(await settleUnsavedFiles([doc.id], { operation: 'move' }))) return;
        const result = await updateDocumentCategory(doc.id, newCategory || '');
        applyMovedFiles(result.moved);
        await refreshFiles();
      } catch (error) {
        console.error('Failed to move file:', error);
        addNotification({ type: 'error', title: 'Move Failed', message: error.message || 'The file could not be moved.' });
      }
      return;
    }
    try {
      await updateDocumentCategory(doc.id, newCategory);

      // Refresh documents list
      await loadDocuments();

      // If this is the current document, update local state
      if (currentDocument?.id === doc.id) {
        setCategory(newCategory);
      }

      // If this is in the right pane, update that too
      if (rightPane.currentDocument?.id === doc.id) {
        setRightPane(prev => ({ ...prev, category: newCategory }));
      }
    } catch (error) {
      console.error('Failed to update document category:', error);
      addNotification({
        type: 'error',
        title: 'Move Failed',
        message: 'Failed to move document.'
      });
    }
  }

  // Tab drag and drop handlers
  function handleTabReorder(fromIndex, toIndex) {
    setOpenTabs(prev => {
      const newTabs = [...prev];
      const [removed] = newTabs.splice(fromIndex, 1);
      newTabs.splice(toIndex, 0, removed);
      return newTabs;
    });
  }

  function handleRightTabReorder(fromIndex, toIndex) {
    setRightPane(prev => {
      const newTabs = [...prev.openTabs];
      const [removed] = newTabs.splice(fromIndex, 1);
      newTabs.splice(toIndex, 0, removed);
      return { ...prev, openTabs: newTabs };
    });
  }

  function handleTabDrop(tabId, fromPane, toIndex) {
    if (fromPane === 'left') {
      // Moving from left to right
      const tab = openTabs.find(t => t.id === tabId);
      if (!tab) return;

      const wasActiveInLeft = currentDocument?.id === tabId;
      const existsInRight = rightPane.openTabs.find(t => t.id === tabId);

      // Remove from left
      setOpenTabs(prev => prev.filter(t => t.id !== tabId));

      // Add to right at specific index only if it doesn't already exist
      if (!existsInRight) {
        setRightPane(prev => {
          const newTabs = [...prev.openTabs];
          newTabs.splice(toIndex, 0, tab);
          return { ...prev, openTabs: newTabs };
        });
      } else {
        // If it exists, just reorder it
        setRightPane(prev => {
          const newTabs = prev.openTabs.filter(t => t.id !== tabId);
          newTabs.splice(toIndex, 0, tab);
          return { ...prev, openTabs: newTabs };
        });
      }

      // Enable split view if not already enabled
      if (!splitViewEnabled) {
        setSplitViewEnabled(true);
      }

      // If this was the current document in left pane, load it in right pane
      if (wasActiveInLeft) {
        // Load document directly without using handleOpenInRightPane to avoid duplicate tab
        getDocument(tabId).then(fullDoc => {
          if (fullDoc) {
            setRightPane(prev => ({
              ...prev,
              currentDocument: fullDoc,
              title: fullDoc.title,
              content: fullDoc.content || '',
              category: fullDoc.category || 'General',
            }));

            lastSavedRightRef.current = {
              title: fullDoc.title,
              content: fullDoc.content || '',
              category: fullDoc.category || 'General',
            };
          }
        });

        // Switch to another tab in left pane if available
        const remainingTabs = openTabs.filter(t => t.id !== tabId);
        if (remainingTabs.length > 0) {
          handleSelectDocument({ id: remainingTabs[0].id });
        } else {
          // No more tabs in left, clear it
          setCurrentDocument(null);
          setTitle('');
          setContent('');
          setCategory('General');
        }
      }
    } else {
      // Moving from right to left
      const tab = rightPane.openTabs.find(t => t.id === tabId);
      if (!tab) return;

      const wasActiveInRight = rightPane.currentDocument?.id === tabId;
      const existsInLeft = openTabs.find(t => t.id === tabId);

      // Remove from right
      setRightPane(prev => ({
        ...prev,
        openTabs: prev.openTabs.filter(t => t.id !== tabId),
      }));

      // Add to left at specific index only if it doesn't already exist
      if (!existsInLeft) {
        setOpenTabs(prev => {
          const newTabs = [...prev];
          newTabs.splice(toIndex, 0, tab);
          return newTabs;
        });
      } else {
        // If it exists, just reorder it
        setOpenTabs(prev => {
          const newTabs = prev.filter(t => t.id !== tabId);
          newTabs.splice(toIndex, 0, tab);
          return newTabs;
        });
      }

      // If this was the current document in right pane, load it in left pane
      if (wasActiveInRight) {
        // Load document directly without using handleSelectDocument to avoid duplicate tab
        getDocument(tabId).then(fullDoc => {
          if (fullDoc) {
            setCurrentDocument(fullDoc);
            setCurrentDocumentId(fullDoc.id);
            setTitle(fullDoc.title);
            setContent(fullDoc.content || '');
            setCategory(fullDoc.category || 'General');

            lastSavedRef.current = {
              title: fullDoc.title,
              content: fullDoc.content || '',
              category: fullDoc.category || 'General',
            };
          }
        });

        // Switch to another tab in right pane if available
        const remainingRightTabs = rightPane.openTabs.filter(t => t.id !== tabId);
        if (remainingRightTabs.length > 0) {
          // Load the next tab in right pane
          getDocument(remainingRightTabs[0].id).then(fullDoc => {
            if (fullDoc) {
              setRightPane(prev => ({
                ...prev,
                currentDocument: fullDoc,
                title: fullDoc.title,
                content: fullDoc.content || '',
                category: fullDoc.category || 'General',
              }));

              lastSavedRightRef.current = {
                title: fullDoc.title,
                content: fullDoc.content || '',
                category: fullDoc.category || 'General',
              };
            }
          });
        } else {
          // Close split view if no more tabs in right pane
          setRightPane({
            currentDocument: null,
            title: '',
            content: '',
            category: 'General',
            openTabs: []
          });
          setSplitViewEnabled(false);
        }
      }
    }
  }

  // Tab context menu handlers
  function handleTabContextMenu(e, tabId, pane = 'left') {
    e.preventDefault();
    e.stopPropagation();

    // Open at the cursor; a useLayoutEffect measures the rendered menu and
    // nudges it on-screen only if it actually overflows the viewport.
    const x = e.clientX;
    const y = e.clientY;

    setTabContextMenuTarget(tabId);
    setTabContextMenuPane(pane);
    setTabContextMenuPosition({ x, y });
    setShowTabContextMenu(true);
  }

  async function handleAddDocumentAsAIContext() {
    if (!tabContextMenuTarget) return;

    // the loader reads the document: the open editor's live text first, else IndexedDB
    const { addDocumentAsAIContext } = await import('../utils/aiContextSources');
    addDocumentAsAIContext(tabContextMenuTarget);

    setShowTabContextMenu(false);
    setTabContextMenuTarget(null);
    setTabContextMenuPane(null);
  }

  async function handleMoveTabToRightPane() {
    if (!tabContextMenuTarget) return;

    const doc = await getDocument(tabContextMenuTarget);
    if (doc) {
      // Calculate new right pane tabs
      const newRightTabs = rightPane.openTabs.find(tab => tab.id === doc.id)
        ? rightPane.openTabs
        : [...rightPane.openTabs, { id: doc.id, title: doc.title, category: doc.category || 'General', inCloud: doc.inCloud }];

      // Open in right pane
      setSplitViewEnabled(true);
      setRightPane({
        currentDocument: doc,
        title: doc.title,
        content: doc.content || '',
        category: doc.category || 'General',
        openTabs: newRightTabs
      });
      lastSavedRightRef.current = {
        title: doc.title,
        content: doc.content || '',
        category: doc.category || 'General'
      };

      // Remove from left pane
      const wasActiveInLeft = currentDocument?.id === doc.id;
      const remainingLeftTabs = openTabs.filter(t => t.id !== doc.id);
      setOpenTabs(remainingLeftTabs);

      // If it was active in left pane, switch to another tab or clear
      if (wasActiveInLeft) {
        if (remainingLeftTabs.length > 0) {
          handleSelectDocument({ id: remainingLeftTabs[remainingLeftTabs.length - 1].id });
        } else {
          // Left pane is now empty - just clear it, right pane has content
          setCurrentDocument(null);
          setTitle('');
          setContent('');
          setCategory('General');
        }
      }
    }
    setShowTabContextMenu(false);
    setTabContextMenuTarget(null);
    setTabContextMenuPane(null);
  }

  async function handleMoveTabToLeftPane() {
    if (!tabContextMenuTarget) return;

    const doc = await getDocument(tabContextMenuTarget);
    if (doc) {
      // Open in left pane
      setCurrentDocument(doc);
      setCurrentDocumentId(doc.id);
      setTitle(doc.title);
      setContent(doc.content || '');
      setCategory(doc.category || 'General');

      // Add to left pane tabs if not already there (checked on the list as it is now)
      setOpenTabs(prev => (prev.some(tab => tab.id === doc.id) ? prev : [...prev, { id: doc.id, title: doc.title, category: doc.category || 'General', inCloud: doc.inCloud }]));

      lastSavedRef.current = {
        title: doc.title,
        content: doc.content || '',
        category: doc.category || 'General'
      };

      // Remove from right pane
      const wasActiveInRight = rightPane.currentDocument?.id === doc.id;
      setRightPane(prev => ({
        ...prev,
        openTabs: prev.openTabs.filter(t => t.id !== doc.id)
      }));

      // If it was active in right pane, switch to another tab or close split view
      if (wasActiveInRight) {
        const remainingTabs = rightPane.openTabs.filter(t => t.id !== doc.id);
        if (remainingTabs.length > 0) {
          // Load the last remaining tab in right pane directly
          const nextDoc = await getDocument(remainingTabs[remainingTabs.length - 1].id);
          if (nextDoc) {
            setRightPane(prev => ({
              ...prev,
              currentDocument: nextDoc,
              title: nextDoc.title,
              content: nextDoc.content || '',
              category: nextDoc.category || 'General'
            }));
            lastSavedRightRef.current = {
              title: nextDoc.title,
              content: nextDoc.content || '',
              category: nextDoc.category || 'General'
            };
          }
        } else {
          // Right pane is now empty - close split view
          setRightPane({
            currentDocument: null,
            title: '',
            content: '',
            category: 'General',
            openTabs: []
          });
          setSplitViewEnabled(false);
        }
      }
    }
    setShowTabContextMenu(false);
    setTabContextMenuTarget(null);
    setTabContextMenuPane(null);
  }

  function handleCloseTabsToLeft(tabId, pane = 'left') {
    const tabs = pane === 'left' ? openTabs : rightPane.openTabs; const index = tabs.findIndex((t) => t.id === tabId); const closing = index > 0 ? tabs.slice(0, index).map((t) => t.id) : [];
    setShowTabContextMenu(false);
    settleUnsavedFiles(closing).then((ok) => { if (ok) { closing.filter(isFsId).forEach(forgetFile); doCloseTabsToLeft(tabId, pane); } });
  }
  function doCloseTabsToLeft(tabId, pane = 'left') {
    const tabs = pane === 'left' ? openTabs : rightPane.openTabs;
    const tabIndex = tabs.findIndex(t => t.id === tabId);
    if (tabIndex > 0) {
      const newTabs = tabs.slice(tabIndex);
      if (pane === 'left') {
        setOpenTabs(newTabs);
        // Note: newTabs will always have at least 1 tab (the target tab), so no need to check for empty
      } else {
        setRightPane(prev => ({ ...prev, openTabs: newTabs }));
      }
    }
    setShowTabContextMenu(false);
  }

  function handleCloseTabsToRight(tabId, pane = 'left') {
    const tabs = pane === 'left' ? openTabs : rightPane.openTabs; const index = tabs.findIndex((t) => t.id === tabId); const closing = index >= 0 ? tabs.slice(index + 1).map((t) => t.id) : [];
    setShowTabContextMenu(false);
    settleUnsavedFiles(closing).then((ok) => { if (ok) { closing.filter(isFsId).forEach(forgetFile); doCloseTabsToRight(tabId, pane); } });
  }
  function doCloseTabsToRight(tabId, pane = 'left') {
    const tabs = pane === 'left' ? openTabs : rightPane.openTabs;
    const tabIndex = tabs.findIndex(t => t.id === tabId);
    if (tabIndex < tabs.length - 1) {
      const newTabs = tabs.slice(0, tabIndex + 1);
      if (pane === 'left') {
        setOpenTabs(newTabs);
        // Note: newTabs will always have at least 1 tab (the target tab), so no need to check for empty
      } else {
        setRightPane(prev => ({ ...prev, openTabs: newTabs }));
      }
    }
    setShowTabContextMenu(false);
  }

  function handleCloseOtherTabs(tabId, pane = 'left') {
    const tabs = pane === 'left' ? openTabs : rightPane.openTabs; const closing = tabs.filter((t) => t.id !== tabId).map((t) => t.id);
    setShowTabContextMenu(false);
    settleUnsavedFiles(closing).then((ok) => { if (ok) { closing.filter(isFsId).forEach(forgetFile); doCloseOtherTabs(tabId, pane); } });
  }
  function doCloseOtherTabs(tabId, pane = 'left') {
    const tabs = pane === 'left' ? openTabs : rightPane.openTabs;
    const tab = tabs.find(t => t.id === tabId);
    if (tab) {
      if (pane === 'left') {
        setOpenTabs([tab]);
        // Note: We're keeping one tab, so no need to check for empty
      } else {
        setRightPane(prev => ({ ...prev, openTabs: [tab] }));
      }
    }
    setShowTabContextMenu(false);
  }

  function handleCloseAllTabs(pane = 'left') {
    const closing = (pane === 'left' ? openTabs : rightPane.openTabs).map((t) => t.id);
    setShowTabContextMenu(false);
    settleUnsavedFiles(closing).then((ok) => { if (ok) { closing.filter(isFsId).forEach(forgetFile); doCloseAllTabs(pane); } });
  }
  function doCloseAllTabs(pane = 'left') {
    if (pane === 'left') {
      // Check if right pane has content
      if (rightPane.openTabs.length > 0) {
        // Move right pane to left pane
        setOpenTabs(rightPane.openTabs);
        setCurrentDocument(rightPane.currentDocument);
        setCurrentDocumentId(rightPane.currentDocument?.id || null);
        setTitle(rightPane.title);
        setContent(rightPane.content);
        setCategory(rightPane.category);

        // Clear right pane
        setRightPane({
          currentDocument: null,
          title: '',
          content: '',
          category: 'General',
          openTabs: []
        });
        setSplitViewEnabled(false);
      } else {
        setOpenTabs([]);
        setCurrentDocument(null);
        setCurrentDocumentId(null);
        setTitle('');
        setContent('');
        setCategory('General');
      }
    } else {
      setRightPane(prev => ({
        ...prev,
        openTabs: [],
        currentDocument: null,
        title: '',
        content: '',
        category: 'General'
      }));
      setSplitViewEnabled(false);
    }
    setShowTabContextMenu(false);
  }

  // Close tab context menu when clicking outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (tabContextMenuRef.current && !tabContextMenuRef.current.contains(event.target)) {
        setShowTabContextMenu(false);
        setTabContextMenuTarget(null);
        setTabContextMenuPane(null);
      }
    }

    if (showTabContextMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showTabContextMenu]);

  // Inside the window through the shared popup placement (src/hooks/usePopupPosition.js): it measures the rendered
  // menu and writes its left / top directly. Never position state set from a measurement: at a fractional layout
  // scale the measured overflow never reaches zero and each pass sets a new position (React's update-depth error).
  usePopupPosition(tabContextMenuRef, { open: showTabContextMenu, anchor: () => ({ left: tabContextMenuPosition.x, top: tabContextMenuPosition.y }), deps: [tabContextMenuPosition.x, tabContextMenuPosition.y] });

  // Close template context menu when clicking outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (templateContextMenuRef.current && !templateContextMenuRef.current.contains(event.target)) {
        setTemplateContextMenu({ visible: false, x: 0, y: 0, type: null, template: null, category: null });
      }
    }

    if (templateContextMenu.visible) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [templateContextMenu.visible]);

  // Inside the window through the shared popup placement (src/hooks/usePopupPosition.js): it measures the rendered
  // menu and writes its left / top directly. Never position state set from a measurement: at a fractional layout
  // scale the measured overflow never reaches zero and each pass sets a new position (React's update-depth error).
  usePopupPosition(templateContextMenuRef, { open: templateContextMenu.visible, anchor: () => ({ left: templateContextMenu.x, top: templateContextMenu.y }), deps: [templateContextMenu.x, templateContextMenu.y] });

  // Split view drag handlers
  useEffect(() => {
    if (!isDraggingSplit) return;

    function handleMouseMove(e) {
      const container = document.getElementById('editor-container');
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const percentage = (x / rect.width) * 100;

      // Constrain between 20% and 80%
      const constrainedPercentage = Math.min(Math.max(percentage, 20), 80);
      setSplitPosition(constrainedPercentage);
    }

    function handleMouseUp() {
      setIsDraggingSplit(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDraggingSplit, setSplitPosition]);

  function handleSplitDragStart(e) {
    e.preventDefault();
    setIsDraggingSplit(true);
  }

  // Cloud document handlers
  // Called after a document is successfully uploaded/synced to the central server.
  // Merges ONLY the cloud metadata from the freshly-updated document into the open
  // editor state (left and/or right pane, matched by id) so `yjsEnabled` flips to
  // true immediately and the still-open editor starts live Yjs sync without the
  // user having to close/reopen the document or run a second manual sync.
  // Content/title are deliberately NOT touched: they may be ahead of the DB copy
  // if the user typed while the upload was in flight. Uses functional updates so
  // no stale-closure state can be re-applied. The sidebar list itself is refreshed
  // separately via onRefreshDocuments/loadDocuments by each upload path.
  function handleCloudUploadSuccess(updatedDoc) {
    if (!updatedDoc || updatedDoc.id == null) return;
    const cloudFields = {
      inCloud: updatedDoc.inCloud,
      cloudDocumentId: updatedDoc.cloudDocumentId,
      ownerId: updatedDoc.ownerId,
      cloudLastUpdated: updatedDoc.cloudLastUpdated,
    };
    if (updatedDoc.permissions !== undefined) {
      cloudFields.permissions = updatedDoc.permissions;
    }
    setCurrentDocument(prev =>
      prev && prev.id === updatedDoc.id ? { ...prev, ...cloudFields } : prev
    );
    setRightPane(prev =>
      prev.currentDocument && prev.currentDocument.id === updatedDoc.id
        ? { ...prev, currentDocument: { ...prev.currentDocument, ...cloudFields } }
        : prev
    );
  }

  // What the page LISTS of the folder: without the hidden files (dot names) unless the Files menu's "Show hidden
  // files" is on (src/utils/filesHidden.js). A view filter: `files` itself - the tabs, the saves, what changed
  // outside - is the whole listing, and the sidebar is handed that (it filters alike, and knows what it left out).
  const filesHidden = useFilesHidden();
  const listedFiles = useMemo(() => filterListing(files, filesHidden), [files, filesHidden]);
  // Find in Files: the top-level folders of the Files folder (a folder's scope covers what is nested in it)
  const topLevelFolders = useMemo(() => {
    const top = new Set();
    for (const f of listedFiles.folders) top.add(f.split('/')[0]);
    for (const d of listedFiles.documents) if (d.category) top.add(d.category.split('/')[0]);
    return Array.from(top).sort((a, b) => a.localeCompare(b));
  }, [listedFiles]);
  // Files: the selected rows that still exist (a file another app removed is no longer selected)
  const liveFileKeys = useMemo(() => {
    if (!selectedFileKeys.length) return selectedFileKeys;
    // (...nor is a row that is not listed any more: hidden files that were ticked when "Show hidden files" went off)
    const paths = new Set(listedFiles.documents.map((d) => `file:${d.path}`));
    const folderKeys = new Set(listedFiles.folders.map((f) => `folder:${f}`));
    for (const d of listedFiles.documents) for (let f = folderOf(d.path); f; f = folderOf(f)) folderKeys.add(`folder:${f}`);
    return selectedFileKeys.filter((k) => paths.has(k) || folderKeys.has(k));
  }, [selectedFileKeys, listedFiles]);
  // the section that is selecting, for the keys and the status bar ("3 selected · Esc to cancel": the shared
  // line of every list that selects, through useSelectionKeys)
  const activeSelection = documentSelectionMode ? { section: 'documents', count: selectedDocuments.length }
    : templateSelectionMode ? { section: 'templates', count: selectedTemplates.length }
      : fileSelectionMode ? { section: 'files', count: liveFileKeys.length } : null;
  const selectingSection = activeSelection?.section || null;
  // While a section is selecting: Esc ends it, Cmd / Ctrl+A selects everything in it, and the context-menu key
  // (or Shift+F10) opens the selection's menu on a selected row - unless the keys belong to a text field, the
  // editor, a dialog or an open menu (the shared keys of every list that selects: src/hooks/useMultiSelect.js).
  useSelectionKeys({
    scope: selectingSection,
    count: activeSelection?.count || 0,
    onEnd: () => endSelections(),
    onSelectAll: () => {
      if (selectingSection === 'documents') setSelectedDocuments(documents.map((d) => d.id));
      if (selectingSection === 'templates') setSelectedTemplates(slashTemplates.map((t) => t.id));
      if (selectingSection === 'files') setSelectedFileKeys([...listedFiles.folders.map((f) => `folder:${f}`), ...listedFiles.documents.map((d) => `file:${d.path}`)]);   // (the rows in the tree: never a hidden file that is not shown)
    },
  });

  // (the files whose Keep mine / Reload theirs notice is up: unsaved AND changed outside)
  const conflictFileIds = useMemo(() => new Set(Object.keys(fileConflicts)), [fileConflicts]);
  // The sidebar's sections, top to bottom: NOTES (the local database), FILES (a folder's Markdown files) and
  // TEMPLATES - shown or hidden from the menus' View submenu (Documents alone by default).
  const filesShown = fsAvailable && fs.visible && !!fs.root;
  // Documents is shown unless turned off; Templates is hidden until turned on (the templates themselves - the "/"
  // commands, creating from a template - do not depend on the section being shown). One section always stays.
  const notesShown = notesVisible || (!filesShown && !templatesVisible);
  const templatesShown = templatesVisible;
  const sidebarView = {
    documents: notesShown,
    files: filesShown,
    templates: templatesShown,
    filesAvailable: fsAvailable,
    toggle: (section) => {
      const shown = [notesShown && 'documents', filesShown && 'files', templatesShown && 'templates'].filter(Boolean);
      if (shown.length === 1 && shown[0] === section) return;   // the last one stays
      if (section === 'documents') setNotesVisible(!notesShown);
      else if (section === 'templates') setTemplatesVisible(!templatesShown);
      else if (section === 'files') toggleFilesSection();   // the first time: the folder dialog (cancelled: stays off)
    },
  };
  const templateSidebar = (
    <TemplateSidebar
      templates={slashTemplates}
      categories={templateCategories}
      loading={false}
      expandedCategories={expandedTemplateCategories}
      onToggleCategory={toggleTemplateCategory}
      onLoadTemplate={handleLoadTemplate}
      onCreateTemplate={handleCreateTemplate}
      onEditTemplate={handleEditTemplate}
      onDeleteTemplate={handleDeleteTemplate}
      onDuplicateTemplate={handleDuplicateTemplate}
      onImportTemplate={handleImportTemplate}
      onExport={handleExportTemplates}
      selectionMode={templateSelectionMode}
      selectedTemplates={selectedTemplates}
      onToggleTemplateSelection={toggleTemplateSelection}
      onToggleSelectionMode={toggleTemplateSelectionMode}
      onSelectionChange={(ids) => setSectionSelection('templates', ids)}
      onExitSelection={endSelections}
      onTemplateContextMenu={handleTemplateContextMenu}
      onCategoryContextMenu={handleCategoryContextMenu}
      isCollapsed={templateSidebarCollapsed}
      onCollapsedChange={setTemplateSidebarCollapsed}
      view={sidebarView}
    />
  );
  const filesSidebar = filesShown ? (
    <FilesSidebar
      storage={storage}
      view={sidebarView}
      documents={files.documents}
      folders={files.folders}
      onExpandedChange={(expanded) => refreshFiles(expanded)}
      reveal={revealedFile}
      error={files.error}
      currentDocument={currentDocument}
      rightPaneDocument={rightPane.currentDocument}
      modifiedIds={modifiedFiles}
      dirtyIds={dirtyFiles}
      conflictIds={conflictFileIds}
      collapsed={filesCollapsed}
      onToggleCollapsed={() => setFilesCollapsed((v) => !v)}
      onSelectDocument={selectDocumentInFront}
      onOpenInRightPane={handleOpenInRightPane}
      onCreateFile={(folder) => handleCreateDocument(folder || '', LIBRARY_FS, { open: false })}
      onCreateSheet={(folder) => handleCreateDocument(folder || '', LIBRARY_FS, { open: false, kind: SHEET_KIND })}
      onImportSheet={(folder) => setSheetImport({ library: LIBRARY_FS, category: folder || '' })}
      onExportSheetXlsx={handleExportSheetXlsx}
      onCreateFolder={handleCreateFolder}
      onRenameDocument={handleRenameDocument}
      onDuplicateDocument={handleDuplicateDocument}
      onDeleteDocument={handleDeleteDocument}
      onMoveDocument={handleUpdateDocumentCategory}
      onRenameFolder={handleRenameFolder}
      onDeleteFolder={handleDeleteFolder}
      onPreview={handlePreview}
      onFindInFiles={openFindInFiles}
      selectionMode={fileSelectionMode}
      selectedKeys={liveFileKeys}
      onToggleSelectionMode={toggleFileSelectionMode}
      onSelectionChange={(keys) => setSectionSelection('files', keys)}
      onExitSelection={endSelections}
      onBulkMove={handleBulkFilesMove}
      onBulkDelete={handleBulkFilesDelete}
    />
  ) : null;
  const notesSidebar = (
    <DocumentSidebar
      documents={sortedDocuments}
      categories={categories}
      categoryData={documentCategoryData}
      currentDocument={currentDocument}
      rightPaneDocument={rightPane.currentDocument}
      onSelectDocument={selectDocumentInFront}
      onCreateDocument={(category) => handleCreateDocument(category, 'db')}
      onCreateSheet={(category) => handleCreateDocument(category, 'db', { kind: SHEET_KIND })}
      onImportSheet={(category) => setSheetImport({ library: 'db', category: category || 'General' })}
      collapsed={notesCollapsed}
      onToggleCollapsed={() => setNotesCollapsed((v) => !v)}
      view={sidebarView}
      onDeleteDocument={handleDeleteDocument}
      onDuplicateDocument={handleDuplicateDocument}
      onRenameDocument={handleRenameDocument}
      onToggleLock={handleToggleLock}
      onPreview={handlePreview}
      onRenameCategory={handleRenameCategory}
      onOpenInRightPane={handleOpenInRightPane}
      onUpdateDocumentCategory={handleUpdateDocumentCategory}
      onRefreshDocuments={loadDocuments}
      onCloudUploadSuccess={handleCloudUploadSuccess}
      onEditCategoryIcon={(categoryName) => {
        const categoryInfo = documentCategoryData.find(c => c.name === categoryName);
        setEditingCategoryForIcon(categoryInfo || null);
        setEditingCategoryName(categoryName);
        setShowIconPicker(true);
      }}
      loading={loading}
      selectionMode={documentSelectionMode}
      selectedDocuments={selectedDocuments}
      onToggleSelectionMode={toggleDocumentSelectionMode}
      onToggleDocumentSelection={toggleDocumentSelection}
      onSelectionChange={(ids) => setSectionSelection('documents', ids)}
      onExitSelection={endSelections}
      onBulkDelete={handleBulkDocumentDelete}
      onBulkMove={handleBulkDocumentMove}
      sortBy={documentSortBy}
      onSortChange={setDocumentSortBy}
      centralServerStatus={centralServerStatus}
      onFindInFiles={openFindInFiles}
    />
  );
  // The sections that are shown (the menus' View submenu), in their fixed order, stacked: one fills the
  // sidebar; two or three are split by the one resizable divider (VerticalResizableDivider - for three, one
  // inside the other's bottom half). Each folds to its header. The sizes are remembered per combination of
  // sections, the collapsed states and the visibility per device - and zen's sidebar overlay shows this very
  // stack, so the two are always the same.
  const sidebarSections = [
    notesShown && { id: 'documents', node: notesSidebar, collapsed: notesCollapsed },
    filesShown && { id: 'files', node: filesSidebar, collapsed: filesCollapsed },
    templatesShown && { id: 'templates', node: templateSidebar, collapsed: templateSidebarCollapsed },
  ].filter(Boolean);
  const sidebarStack = (sections) => {
    if (sections.length === 0) return null;
    if (sections.length === 1) return <div className="flex flex-col h-full bg-os-card" data-sidebar-sections={sections[0].id}>{sections[0].node}</div>;
    const [top, ...rest] = sections;
    const ids = sections.map((section) => section.id).join('+');
    return (
      <VerticalResizableDivider
        key={ids}
        defaultTopHeight={rest.length === 2 ? 40 : 60}
        minTopHeight={rest.length === 2 ? 15 : 25}
        maxTopHeight={85}
        // (Documents over Templates is the split the sidebar always had: its remembered size is kept)
        storageKey={ids === 'documents+templates' ? 'document-sidebar-vertical-split' : `document-sidebar-split:${ids}`}
        topCollapsed={top.collapsed}
        bottomCollapsed={rest.every((section) => section.collapsed)}
        bottomCollapsedHeight={61 * rest.length}
        topContent={top.node}
        bottomContent={sidebarStack(rest)}
      />
    );
  };
  // what the status bar is about: the document of the pane last used
  const statusDocument = (activePane === 'right' && rightPane.currentDocument) || currentDocument || rightPane.currentDocument || null;
  const fileConflictOf = (doc) => (doc && fileConflicts[doc.id]) || null;
  // A file that is shown, not edited - an image, a PDF, an audio file - gets its viewer in place of the editor
  // (null: the editor). The PDF viewer is its own chunk: pdf.js is loaded when the first PDF is opened.
  const viewerFor = (pane, doc) => {
    if (!doc || !isFsId(doc.id)) return null;
    const kind = fsKindOf(doc.id);
    if (!isViewerKind(kind)) return null;
    const props = {
      documentId: doc.id,
      active: pane === 'left' ? (activePane !== 'right' || !rightPane.currentDocument) : (activePane === 'right' || !currentDocument),
      onInfo: imageInfoHandler(doc.id),
      fileConflict: fileConflictOf(doc),
      onResolveFileConflict: (choice) => resolveFileConflict(pane, choice),
    };
    if (kind === 'image') return <ImageViewer key={doc.id} {...props} />;
    if (kind === 'audio') return <AudioPlayer key={doc.id} {...props} />;
    return <Suspense key={doc.id} fallback={<div className="flex-1 bg-os-card-secondary" data-testid="pdf-loading-chunk" />}><PdfViewer {...props} /></Suspense>;
  };
  // A SHEET - a record of the database whose kind is 'sheet', or a .jsheet file - gets the Sheet editor in place of
  // the Markdown editor. It is handed the pane's text and answers with the new text, exactly like the Markdown
  // editor: saving, the unsaved marker, the tab's buffer and Keep mine / Reload theirs are the page's, unchanged.
  const sheetFor = (pane, doc) => {
    if (!doc || !isSheetDocument(doc)) return null;
    const left = pane === 'left';
    return (
      <Suspense key={doc.id} fallback={<div className="flex-1 bg-os-card" data-testid="sheet-loading-chunk" />}>
        <SheetEditor
          documentId={doc.id}
          title={left ? title : rightPane.title}
          content={left ? content : rightPane.content}
          onContentChange={left ? (e) => setContent(e.target.value) : (e) => editRightPane({ content: e.target.value })}
          pendingKey={`${pane}:${doc.id}`}
          document={doc}
          locked={doc.locked === true}
          fileConflict={fileConflictOf(doc)}
          onResolveFileConflict={(choice) => resolveFileConflict(pane, choice)}
          statusActive={statusDocument === doc}   /* the app's status bar speaks for one document: the active pane's */
        />
      </Suspense>
    );
  };
  // the tabs that are sheets ("Sheet" under a database sheet's name; no icon in the strip, as a document's tab)
  const sheetTabIds = new Set([...openTabs, ...rightPane.openTabs].map((t) => t.id).filter((id) => (isFsId(id) ? isSheetDocument(id) : documents.some((d) => d.id === id && d.kind === SHEET_KIND))));
  // the audio tabs that are playing now (the speaker on their tab): { [id]: 'playing' | 'muted' }
  const audioVersion = useSyncExternalStore(subscribeAllAudio, audioTabsVersion, audioTabsVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed when any tab's audio changes
  const audioTabs = useMemo(() => playingAudioTabs(), [audioVersion]);
  // tabs of files that cannot be opened now: the folder is not found (all of them), or the file is gone
  const unavailableTabIds = fs.visible && fs.missing
    ? new Set([...openTabs, ...rightPane.openTabs].map((t) => t.id).filter(isFsId))
    : unavailableFiles;
  // "New Document" with nothing open: a note or a sheet - and, with Files showing, the file beside them, each named
  // (on a phone this is where a new item is made without opening the sidebar)
  const emptyAction = (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button variant="primary" size="lg" onClick={() => handleCreateDocument(undefined, 'db')}>New Document</Button>
      <Button size="lg" onClick={() => handleCreateDocument(undefined, 'db', { kind: SHEET_KIND })} data-testid="empty-new-sheet">New Sheet</Button>
      {filesShown && <Button size="lg" onClick={() => handleCreateDocument('', LIBRARY_FS)} data-testid="empty-new-file">New File</Button>}
    </div>
  );

  return (
    <div className="flex h-full overflow-hidden font-text">
      {/* Combined Sidebar (Documents + Files + Templates) */}

      {/* in zen the sidebar is rendered too: ResizableSidebar then draws the left-edge tab and the zen side overlay (the
          document list and the Templates section, resizable, closing when a document is chosen) instead of the column */}
      {(innerSidebarVisible || isMobile || zen) && (
        <ResizableSidebar
          defaultWidth={250}
          minWidth={200}
          maxWidth={900}
          canvasMinWidth={480}   /* the list grows until the editor would be narrower than this */
          storageKey="document-sidebar-width"
          testId="document-sidebar"
          zenLabel="Documents"
          zenCloseOn={currentDocumentId}
        >
          {sidebarStack(sidebarSections)}
        </ResizableSidebar>
      )}

      {/* Main Editor Area */}
      <ContentShell className="flex-1 flex flex-col overflow-hidden">
        {/* (the Run panel is the bottom panel of this column, above the status bar: the desktop app, or a server with Files on) */}
        <RunPanelLayout documentId={statusDocument?.id}>
        {/* Editor Content */}
        {!currentDocument && openTabs.length === 0 && !splitActive && isMobile ? (
          <div className="flex-1 flex flex-col">
            {/* a phone still needs the header (its sidebar button) with nothing open */}
            <TabBar tabs={[]} pageTitle="Documents" />
            <div className="flex-1 flex items-center justify-center">
              <EmptyState icon={FileText} title="No Document Selected" description="Create a new document or select one from the list" action={emptyAction} />
            </div>
          </div>
        ) : !currentDocument && openTabs.length === 0 && !splitActive ? (
          <div className="flex-1 flex items-center justify-center">
            <EmptyState icon={FileText} title="No Document Selected" description="Create a new document or select one from the list" action={emptyAction} />
          </div>
        ) : (
          <div id="editor-container" className="flex-1 flex overflow-hidden relative">
          {/* Backdrop during split resize */}
          {isDraggingSplit && (
            <div
              className="fixed inset-0"
              style={{
                zIndex: 2147483646,
                cursor: 'col-resize'
              }}
            />
          )}

          {/* Left Pane - Only show if it has tabs (documents, or side previews of the right pane's documents) */}
          {leftStripTabs.length > 0 && (
            <>
              <div
                className="flex flex-col h-full overflow-hidden min-w-0"
                data-testid="documents-pane-left"
                data-canvas-pane={leftSidePreview == null ? '' : undefined}   /* an editor pane: the sidebars' floor (ResizableSidebar canvasMinWidth) holds for it, not for a pane showing a side preview */
                style={{ width: splitActive ? `${splitPosition}%` : '100%' }}
                onMouseDownCapture={() => setActivePane('left')}
                onFocusCapture={() => setActivePane('left')}
              >
                {/* Tabs (in zen too, as on every page) */}
                <TabBar
                  pageTitle="Documents"
                  tabs={leftStripTabs}
                  activeTabId={leftSidePreview != null ? previewTabId(leftSidePreview) : currentDocument?.id}
                  onTabClick={(tab) => handlePaneTabClick('left', tab)}
                  onTabClose={(tabId) => handlePaneTabClose('left', tabId)}
                  onTabReorder={(from, to) => handlePaneTabReorder('left', from, to)}
                  onTabDrop={(tabId, fromPane, toIndex) => handlePaneTabDrop(tabId, fromPane, toIndex)}
                  onTabContextMenu={handleTabContextMenu}
                  paneId="left"
                  unavailableTabIds={unavailableTabIds}
                  dirtyTabIds={dirtyFiles}
                  modifiedTabIds={modifiedFiles}
                  conflictTabIds={conflictFileIds}
                  audioTabs={audioTabs}
                  sheetTabIds={sheetTabIds}
                />

                {/* A side preview in front: the editor stays mounted behind it (hidden), so its document, its
                    unsaved text and its live session are as they were when its tab is chosen again */}
                {leftSidePreview != null && sidePreviewPane('left', leftSidePreview)}

                {/* Editor (a reading-aids surface: Settings > Accessibility applies here) */}
                {openTabs.length > 0 && <ReadingAidsSurface className="flex-1 flex flex-col min-h-0 overflow-hidden" testId="reading-aids-surface" hidden={leftSidePreview != null}>
                  {viewerFor('left', currentDocument) || sheetFor('left', currentDocument) || <DocumentEditor
                    documentId={currentDocument?.id}
                    document={currentDocument}
                    title={title}
                    content={content}
                    category={category}
                    onTitleChange={(e) => setTitle(e.target.value)}
                    onContentChange={(e) => setContent(e.target.value)}
                    onCategoryChange={(e) => setCategory(e.target.value)}
                    templates={isFileDocument(currentDocument) ? fileSlashTemplates : slashTemplates}
                    locked={currentDocument?.locked}
                    categories={categories}
                    isOnline={isOnline}
                    engineTemplates={engineTemplates}
                    onSearchInEngine={handleSearchInEngine}
                    syncNotice={syncNotice && syncNotice.docId === currentDocument?.id ? syncNotice : null}
                    onDismissSyncNotice={dismissSyncNotice}
                    onOpenDocumentById={openDocumentById}
                    linkableDocuments={documents}
                    fileConflict={fileConflictOf(currentDocument)}
                    onResolveFileConflict={(choice) => resolveFileConflict('left', choice)}
                  />}
                </ReadingAidsSurface>}
              </div>

              {/* Draggable Divider - Only show if split view is enabled */}
              {splitActive && (
                <div
                  onMouseDown={handleSplitDragStart}
                  className="shrink-0 border-l border-os-border cursor-col-resize hover:border-os-blue transition-colors"
                  style={{
                    zIndex: isDraggingSplit ? 2147483647 : 10
                  }}
                />
              )}
            </>
          )}

          {/* Right Pane - Show when split view enabled or when left pane is empty */}
          {(splitActive || leftStripTabs.length === 0) && rightStripTabs.length > 0 && (
            <div
              className="flex flex-col h-full overflow-hidden min-w-0"
              data-testid="documents-pane-right"
              data-canvas-pane={rightSidePreview == null ? '' : undefined}
              style={{ width: splitActive && leftStripTabs.length > 0 ? `${100 - splitPosition}%` : '100%' }}
              onMouseDownCapture={() => setActivePane('right')}
              onFocusCapture={() => setActivePane('right')}
            >
              {/* Right Tabs */}
              <TabBar
                tabs={rightStripTabs}
                activeTabId={rightSidePreview != null ? previewTabId(rightSidePreview) : rightPane.currentDocument?.id}
                onTabClick={(tab) => handlePaneTabClick('right', tab)}
                onTabClose={(tabId) => handlePaneTabClose('right', tabId)}
                onTabReorder={(from, to) => handlePaneTabReorder('right', from, to)}
                onTabDrop={(tabId, fromPane, toIndex) => handlePaneTabDrop(tabId, fromPane, toIndex)}
                onTabContextMenu={handleTabContextMenu}
                paneId="right"
                unavailableTabIds={unavailableTabIds}
                  dirtyTabIds={dirtyFiles}
                  modifiedTabIds={modifiedFiles}
                  conflictTabIds={conflictFileIds}
                  audioTabs={audioTabs}
                  sheetTabIds={sheetTabIds}
              />

              {/* A side preview in front (the right editor, when the pane has documents, stays mounted behind it) */}
              {rightSidePreview != null && sidePreviewPane('right', rightSidePreview)}

              {/* Right Editor (a reading-aids surface too) */}
              {rightPaneTabs.length > 0 && <ReadingAidsSurface className="flex-1 flex flex-col min-h-0 overflow-hidden" testId="reading-aids-surface-right" hidden={rightSidePreview != null}>
                {viewerFor('right', rightPane.currentDocument) || sheetFor('right', rightPane.currentDocument) || <DocumentEditor
                  documentId={rightPane.currentDocument?.id}
                  document={rightPane.currentDocument}
                  title={rightPane.title}
                  content={rightPane.content}
                  category={rightPane.category}
                  onTitleChange={(e) => editRightPane({ title: e.target.value })}
                  onContentChange={(e) => editRightPane({ content: e.target.value })}
                  onCategoryChange={(e) => editRightPane({ category: e.target.value })}
                  templates={isFileDocument(rightPane.currentDocument) ? fileSlashTemplates : slashTemplates}
                  locked={rightPane.currentDocument?.locked}
                  categories={categories}
                  isOnline={isOnline}
                  engineTemplates={engineTemplates}
                  onSearchInEngine={handleSearchInEngine}
                  onOpenDocumentById={openDocumentById}
                  linkableDocuments={documents}
                  fileConflict={fileConflictOf(rightPane.currentDocument)}
                  onResolveFileConflict={(choice) => resolveFileConflict('right', choice)}
                />}
              </ReadingAidsSurface>}
            </div>
          )}
          </div>
        )}
        </RunPanelLayout>

        {/* The page's items in the app's status bar (the editor's line and the "changed outside Jacarium"
            messages, at the bar's left); it also tells the bar which library the active document is of, so
            the connection indicator says "Not synced" for a file. */}
        <SheetCsvImportModal isOpen={sheetImport !== null} allowSheet onClose={() => setSheetImport(null)} onImport={handleImportSheet} target={sheetImport && sheetImport.library === LIBRARY_FS ? 'a new .jsheet file' : 'a new sheet'} />
        {unsavedPrompt && (
          <UnsavedFilesDialog
            names={unsavedPrompt.names}
            operation={unsavedPrompt.operation}
            onAnswer={(answer) => { const { resolve } = unsavedPrompt; setUnsavedPrompt(null); resolve(answer); }}
          />
        )}
        <DocumentStatusItems
          document={statusDocument}
          library={statusDocument ? libraryOf(statusDocument) : 'db'}
          message={statusMessage}
          messageAction={statusAction}
          saving={fileSaving}
          unsaved={!!statusDocument && dirtyFiles.has(statusDocument.id)}
          autoSaveNote={(() => { const rule = statusDocument && isFsId(statusDocument.id) ? (statusDocument.id === currentDocument?.id ? leftRule : rightRule) : null; return rule && rule.tiered ? statusNote(rule, saveKeyLabel || formatShortcut('Mod+KeyS')) : ''; })()}
          fileInfo={statusDocument ? fileInfo[statusDocument.id] : null}
          imageInfo={statusDocument ? imageInfo[statusDocument.id] : null}
        />
        {/* (after them: the active file's interpreter and the Run panel's toggle) */}
        <RunStatusItems documentId={statusDocument?.id} />

      </ContentShell>

      {/* Tab Context Menu */}
      {showTabContextMenu && (
        <div
          ref={tabContextMenuRef}
          className="fixed bg-os-card border border-os-border rounded-lg shadow-lg z-50 py-1.5 max-h-[90vh] overflow-y-auto"
          style={{ left: `${tabContextMenuPosition.x}px`, top: `${tabContextMenuPosition.y}px` }}
        >
          {isPreviewTabId(tabContextMenuTarget) ? (
            /* a side preview's tab: it is a view, not a document - the one thing to do with it is close it */
            <ContextMenuItem
              action="closeTab"
              label="Close Preview"
              testId="tab-close-preview"
              onClick={() => {
                handlePaneTabClose(tabContextMenuPane, tabContextMenuTarget);
                setShowTabContextMenu(false);
                setTabContextMenuTarget(null);
                setTabContextMenuPane(null);
              }}
            />
          ) : (<>
          {/* Pane switching option */}
          {tabContextMenuPane === 'left' && (
            <button
              onClick={handleMoveTabToRightPane}
              className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
            >
              <MenuItemIcon action="openRight" />
              Open in Right Side
            </button>
          )}
          {tabContextMenuPane === 'right' && (
            <button
              onClick={handleMoveTabToLeftPane}
              className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
            >
              <MenuItemIcon action="openLeft" />
              Open in Left Side
            </button>
          )}

          {/* Divider */}
          {tabContextMenuPane && <div className="border-t border-os-border my-1"></div>}

          {/* Add as AI Context (a Documents feature: the context loader reads database documents) */}
          {supports(tabContextMenuTarget, 'aiContext') && (
          <button
            onClick={handleAddDocumentAsAIContext}
            className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
          >
            <MenuItemIcon action="aiContext" />
            Add as AI Context
          </button>
          )}

          {/* a file's tab: run it (a file an interpreter runs), and where the file is */}
          {isFileDocument(tabContextMenuTarget) && <RunFileMenuItem path={fsPathOf(tabContextMenuTarget)} onDone={() => setShowTabContextMenu(false)} />}
          {isFileDocument(tabContextMenuTarget) && !isFsLibraryRemote() && (
            <ContextMenuItem
              action="revealInFolder"
              label={revealLabel()}
              testId="tab-reveal-in-folder"
              onClick={() => { storage.reveal(LIBRARY_FS, tabContextMenuTarget); setShowTabContextMenu(false); }}
            />
          )}

          {/* an audio tab: its sound, without going to the tab */}
          {isFsId(tabContextMenuTarget) && hasAudio(tabContextMenuTarget) && (
            <>
              <ContextMenuItem
                action={audioState(tabContextMenuTarget).muted ? 'unmuteTab' : 'muteTab'}
                label={audioState(tabContextMenuTarget).muted ? 'Unmute tab' : 'Mute tab'}
                testId="tab-mute"
                onClick={() => { toggleAudioMuted(tabContextMenuTarget); setShowTabContextMenu(false); }}
              />
              <ContextMenuItem
                action={audioState(tabContextMenuTarget).playing ? 'pauseAudio' : 'playAudio'}
                label={audioState(tabContextMenuTarget).playing ? 'Pause' : 'Play'}
                testId="tab-play-pause"
                onClick={() => { toggleAudio(tabContextMenuTarget); setShowTabContextMenu(false); }}
              />
            </>
          )}

          {/* Preview (a code file or an image has none: the entries are not offered) */}
          {canPreview(tabContextMenuTarget) && <button
            onClick={() => {
              const doc = documents.find(d => d.id === tabContextMenuTarget) || (isFsId(tabContextMenuTarget) ? fsDocumentOf(tabContextMenuTarget) : null);
              if (doc) {
                handlePreview(doc, tabContextMenuPane);
              }
              setShowTabContextMenu(false);
            }}
            className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
          >
            <MenuItemIcon action="preview" />
            Preview
          </button>}

          {/* Preview in the other pane (src/utils/sidePreview.js): only where a second pane can be opened -
              not in the phone layout, not in a narrow window */}
          {splitPanesAvailable && tabContextMenuPane && canPreview(tabContextMenuTarget) && (
            <ContextMenuItem
              action="previewSide"
              label={tabContextMenuPane === 'left' ? 'Preview in Right Pane' : 'Preview in Left Pane'}
              testId="tab-preview-other-pane"
              onClick={handlePreviewInOtherPane}
            />
          )}

          {/* Lock/Unlock */}
          {(() => {
            const doc = documents.find(d => d.id === tabContextMenuTarget);
            return doc ? (
              doc.locked ? (
                <button
                  onClick={() => {
                    handleToggleLock(doc);
                    setShowTabContextMenu(false);
                  }}
                  className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
                >
                  <MenuItemIcon action="unlock" />
                  Unlock
                </button>
              ) : (
                <button
                  onClick={() => {
                    handleToggleLock(doc);
                    setShowTabContextMenu(false);
                  }}
                  className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
                >
                  <MenuItemIcon action="lock" />
                  Lock
                </button>
              )
            ) : null;
          })()}

          <div className="border-t border-os-border my-1"></div>

          {/* Copy Name */}
          <button
            onClick={() => {
              const tabs = tabContextMenuPane === 'left' ? openTabs : rightPane.openTabs;
              const tab = tabs.find(t => t.id === tabContextMenuTarget);
              if (tab) {
                navigator.clipboard.writeText(tab.title || '');
              }
              setShowTabContextMenu(false);
            }}
            className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
          >
            <MenuItemIcon action="copyText" />
            Copy Name
          </button>

          <div className="border-t border-os-border my-1"></div>

          {/* Tab Close Options */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (tabContextMenuPane === 'left') {
                handleTabClose(tabContextMenuTarget);
              } else {
                handleRightTabClose(tabContextMenuTarget);
              }
              setShowTabContextMenu(false);
            }}
            className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
          >
            <MenuItemIcon action="closeTab" />
            Close This Tab
          </button>
          <button
            onClick={() => handleCloseTabsToLeft(tabContextMenuTarget, tabContextMenuPane)}
            disabled={
              tabContextMenuPane === 'left'
                ? openTabs.findIndex(t => t.id === tabContextMenuTarget) === 0
                : rightPane.openTabs.findIndex(t => t.id === tabContextMenuTarget) === 0
            }
            className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <MenuItemIcon action="closeTab" />
            Close Tabs to Left
          </button>
          <button
            onClick={() => handleCloseTabsToRight(tabContextMenuTarget, tabContextMenuPane)}
            disabled={
              tabContextMenuPane === 'left'
                ? openTabs.findIndex(t => t.id === tabContextMenuTarget) === openTabs.length - 1
                : rightPane.openTabs.findIndex(t => t.id === tabContextMenuTarget) === rightPane.openTabs.length - 1
            }
            className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <MenuItemIcon action="closeTab" />
            Close Tabs to Right
          </button>
          <button
            onClick={() => handleCloseOtherTabs(tabContextMenuTarget, tabContextMenuPane)}
            disabled={
              tabContextMenuPane === 'left' ? openTabs.length === 1 : rightPane.openTabs.length === 1
            }
            className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <MenuItemIcon action="closeTab" />
            Close Other Tabs
          </button>
          <button
            onClick={() => handleCloseAllTabs(tabContextMenuPane)}
            className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
          >
            <MenuItemIcon action="closeTab" />
            Close All Tabs
          </button>
          </>)}
        </div>
      )}

      {/* Template Context Menu */}
      {templateContextMenu.visible && (
        <div
          ref={templateContextMenuRef}
          data-testid="templates-context-menu"
          className="sc-context-menu fixed bg-os-card border border-os-border rounded-lg shadow-lg z-50 py-1.5 min-w-[180px] max-h-[90vh] overflow-y-auto"
          style={{ left: `${templateContextMenu.x}px`, top: `${templateContextMenu.y}px` }}
        >
          {templateContextMenu.type === 'template' && (
            <>
              <button
                onClick={() => {
                  handleEditTemplate(templateContextMenu.template);
                  setTemplateContextMenu({ visible: false, x: 0, y: 0, type: null, template: null, category: null });
                }}
                className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="edit" />
                Edit Template
              </button>
              <button
                onClick={() => {
                  handleDuplicateTemplate(templateContextMenu.template);
                  setTemplateContextMenu({ visible: false, x: 0, y: 0, type: null, template: null, category: null });
                }}
                className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="duplicate" />
                Duplicate
              </button>
              <div className="border-t border-os-border my-1"></div>
              <button
                onClick={() => {
                  handleDeleteTemplate(templateContextMenu.template.id);
                  setTemplateContextMenu({ visible: false, x: 0, y: 0, type: null, template: null, category: null });
                }}
                className="w-full px-4 py-2 text-left text-sm text-(--chart-bad) hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="delete" danger />
                Delete Template
              </button>
            </>
          )}

          {templateContextMenu.type === 'bulk' && (
            <>
              <div className="border-b border-os-border" data-testid="bulk-menu-count">
                <ContextMenuLabel label={`${selectedTemplates.length} selected`} />
              </div>
              <button
                onClick={() => {
                  handleBulkTemplateDelete();
                  setTemplateContextMenu({ visible: false, x: 0, y: 0, type: null, template: null, category: null });
                }}
                className="w-full px-4 py-2 text-left text-sm text-(--chart-bad) hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="delete" danger />
                Delete Selected
              </button>
            </>
          )}

          {templateContextMenu.type === 'category' && (
            <>
              <button
                onClick={() => {
                  const categoryTemplates = documentTemplates.filter(t => t.category === templateContextMenu.category);
                  const dataStr = JSON.stringify(categoryTemplates, null, 2);
                  const dataBlob = new Blob([dataStr], { type: 'application/json' });
                  const url = URL.createObjectURL(dataBlob);
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = `${templateContextMenu.category}-templates.json`;
                  link.click();
                  URL.revokeObjectURL(url);
                  setTemplateContextMenu({ visible: false, x: 0, y: 0, type: null, template: null, category: null });
                }}
                className="w-full px-4 py-2 text-left text-sm text-os-text-primary hover:bg-os-card-secondary flex items-center gap-2"
              >
                <MenuItemIcon action="exportJson" />
                Export Category
              </button>
            </>
          )}
        </div>
      )}

      {/* Template Delete Modal */}
      <ConfirmationModal
        isOpen={showTemplateDeleteModal && !!templateToDelete}
        onClose={() => {
          setShowTemplateDeleteModal(false);
          setTemplateToDelete(null);
        }}
        onConfirm={confirmDeleteTemplate}
        title="Delete Template"
        message={`Are you sure you want to delete "${templateToDelete?.name}"?\n\nThis action cannot be undone.`}
        confirmText="Delete Template"
        dangerous={true}
      />

      {/* Bulk Template Delete Modal */}
      <ConfirmationModal
        isOpen={showBulkTemplateDeleteModal}
        onClose={() => setShowBulkTemplateDeleteModal(false)}
        onConfirm={confirmBulkTemplateDelete}
        title="Delete Templates"
        message={`Are you sure you want to delete ${selectedTemplates.length} template${selectedTemplates.length !== 1 ? 's' : ''}?\n\nThis action cannot be undone.`}
        confirmText="Delete Templates"
        dangerous={true}
      />

      {/* Bulk Document Delete Modal */}
      {showBulkDocumentDeleteModal && (() => {
        const selectedDocs = documents.filter(doc => selectedDocuments.includes(doc.id));
        const lockedDocs = selectedDocs.filter(doc => doc.locked);
        const hasLockedDocs = lockedDocs.length > 0;

        // If no locked docs, use ConfirmationModal
        if (!hasLockedDocs) {
          return (
            <ConfirmationModal
              isOpen={true}
              onClose={() => {
                setShowBulkDocumentDeleteModal(false);
                setBulkDeleteConfirmText('');
              }}
              onConfirm={confirmBulkDocumentDelete}
              title="Delete Documents"
              message={`Are you sure you want to delete ${selectedDocuments.length} document${selectedDocuments.length !== 1 ? 's' : ''}?\n\nThis action cannot be undone.`}
              confirmText="Delete Documents"
              dangerous={true}
            />
          );
        }

        // For locked docs, show custom modal with text input
        return (
          <div
            className="sc-modal-backdrop fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
            onClick={() => {
              setShowBulkDocumentDeleteModal(false);
              setBulkDeleteConfirmText('');
            }}
          >
            <div
              role="dialog" aria-modal="true" aria-label="Dialog" className="sc-modal-panel bg-os-modal rounded-lg shadow-xl w-full max-w-md"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6">
                <div className="flex items-start gap-4 mb-4">
                  <div className="p-3 rounded-full bg-(--status-danger-bg) shrink-0">
                    <Trash2 size={24} className="text-(--chart-bad)" />
                  </div>
                  <div className="flex-1">
                    <h3 className="text-lg font-semibold text-os-text-primary mb-2">
                      Delete Documents?
                    </h3>
                    <div className="text-sm text-os-text-secondary mb-4">
                      <p className="mb-2">
                        You are about to delete <strong>{selectedDocuments.length} document{selectedDocuments.length !== 1 ? 's' : ''}</strong>.
                      </p>
                      <p className="mb-2">
                        <strong className="text-(--chart-warn)">{lockedDocs.length} {lockedDocs.length === 1 ? 'is' : 'are'} 🔒 LOCKED</strong>.
                      </p>
                      <p className="mb-2">
                        This action cannot be undone.
                      </p>
                      <p className="font-semibold">
                        To confirm, type <code className="bg-(--status-danger-bg) px-2 py-1 rounded-sm text-(--status-danger-fg)">I REALLY DO</code> below:
                      </p>
                    </div>
                    <input
                      type="text"
                      value={bulkDeleteConfirmText}
                      onChange={(e) => setBulkDeleteConfirmText(e.target.value)}
                      placeholder="Type: I REALLY DO"
                      className="w-full px-3 py-2 border border-os-input-border rounded-sm outline-hidden bg-os-input-bg text-os-text-primary placeholder:text-os-text-muted focus:border-(--chart-bad) focus:ring-2 focus:ring-(--chart-bad)"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && bulkDeleteConfirmText === 'I REALLY DO') {
                          confirmBulkDocumentDelete();
                        } else if (e.key === 'Escape') {
                          setShowBulkDocumentDeleteModal(false);
                          setBulkDeleteConfirmText('');
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3 mt-6">
                  <button
                    onClick={() => {
                      setShowBulkDocumentDeleteModal(false);
                      setBulkDeleteConfirmText('');
                    }}
                    className="px-4 py-2 bg-os-modal border border-os-input-border text-os-text-primary text-sm hover:bg-os-card-secondary transition-colors rounded-sm"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmBulkDocumentDelete}
                    disabled={bulkDeleteConfirmText !== 'I REALLY DO'}
                    className="btn btn-danger-solid px-4 py-2 text-sm"
                  >
                    Delete Documents
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}


      {/* Template Modal */}
      <DocumentTemplateModal
        isOpen={showTemplateModal}
        template={editingTemplate}
        existingCategories={templateCategories.length > 0 ? templateCategories : ['General']}
        onSave={handleSaveTemplate}
        onClose={() => {
          setShowTemplateModal(false);
          setEditingTemplate(null);
        }}
      />

      {/* Engine Input Modal for Search In feature */}
      <EngineInputModal
        isOpen={showEngineInputModal}
        template={currentEngineTemplate}
        prefilledText={prefilledSearchText}
        onSearch={() => {
          setShowEngineInputModal(false);
          setCurrentEngineTemplate(null);
          setPrefilledSearchText('');
        }}
        onCancel={() => {
          setShowEngineInputModal(false);
          setCurrentEngineTemplate(null);
          setPrefilledSearchText('');
        }}
      />

      {/* Find in Files (floating, non-modal) */}
      <FindInFilesWindow
        open={findInFiles.open}
        scope={findInFiles.scope}
        onScopeChange={(scope) => setFindInFiles((prev) => ({ ...prev, scope }))}
        categories={categories}
        // (Files in the "Search in" list: All Files and the top-level folders only)
        fileFolders={filesShown ? topLevelFolders : null}
        filesRoot={FILES_SCOPE}
        // (the window reloads its text when this list changes: the files' part is "the tree was refreshed")
        // (...and "hidden files are shown / are not" changed what is searched)
        documents={filesShown ? [...documents, { id: 'fs:#refresh', updatedAt: filesTick }, { id: 'fs:#hidden', updatedAt: `${filesHidden.show}:${filesHidden.revealed.size}` }] : documents}
        loadDocuments={filesShown ? loadSearchDocuments : undefined}
        onClose={closeFindInFiles}
        onOpenDocument={handleOpenFindResult}
      />

      {/* The folder the FILES section shows: chosen the first time, changed later ("Storage settings...") */}
      <FolderDialog
        isOpen={folderDialogOpen}
        onClose={() => setFolderDialogOpen(false)}
        current={fs}
        onOpened={() => { setFilesCollapsed(false); refreshFiles(); }}
      />

      {/* Icon Picker Modal */}
      <IconPickerModal
        isOpen={showIconPicker}
        onClose={() => {
          setShowIconPicker(false);
          setEditingCategoryForIcon(null);
          setEditingCategoryName(null);
        }}
        onSelect={async (iconName) => {
          try {
            if (editingCategoryForIcon) {
              // Category exists in DB, update it
              await updateCategoryIcon(editingCategoryForIcon.id, { icon: iconName });
              addNotification('Category icon updated', 'success');
            } else if (editingCategoryName) {
              // Category doesn't exist in DB, create it. createDocumentCategory
              // is idempotent by name: if a row appeared in the meantime it is
              // returned instead (created: false), so set the icon on it.
              const created = await createDocumentCategory({
                name: editingCategoryName,
                icon: iconName
              });
              if (created.created === false) {
                await updateCategoryIcon(created.id, { icon: iconName });
              }
              addNotification('Category created with icon', 'success');
            }

            // Reload category data
            const categoryData = await getDocumentCategories();
            setDocumentCategoryData(categoryData);
          } catch (error) {
            console.error('Error saving category icon:', error);
            addNotification('Failed to save category icon', 'error');
          }

          setShowIconPicker(false);
          setEditingCategoryForIcon(null);
          setEditingCategoryName(null);
        }}
        currentIcon={editingCategoryForIcon?.icon}
      />
    </div>
  );
}
