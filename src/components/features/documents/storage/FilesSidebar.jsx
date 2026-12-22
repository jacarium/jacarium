import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileText, Folder, FolderX } from 'lucide-react';
import { useLocalStorage } from '../../../../hooks/useLocalStorage';
import { useTreeSelection } from '../../../../hooks/useTreeSelection';
import SelectableTree from '../../../common/sidebar/SelectableTree';
import NameText from '../../../common/NameText';
import { SELECTED_BAR, SELECTED_ROW } from '../../../common/sidebar/selectionStyle';
import { useContextMenu, useDropdownMenu } from '../../../../hooks/useContextMenu';
import SidebarHeader from '../../../common/sidebar/SidebarHeader';
import CategorySection from '../../../common/sidebar/CategorySection';
import ItemList from '../../../common/sidebar/ItemList';
import InlineEdit from '../../../common/inputs/InlineEdit';
import HamburgerMenu, { HamburgerMenuDivider, HamburgerMenuItem } from '../../../common/menus/HamburgerMenu';
import ContextMenu, { ContextMenuDivider, ContextMenuItem, ContextMenuLabel } from '../../../common/menus/ContextMenu';
import { countOf, multiSelectClick, topLevelSelection } from '../../../../utils/multiSelect';
import { rowOffsets, scrollHeightCap, scrollScale, scrollTopToReveal, visibleRange } from '../../../../utils/windowedRows';
import CategorySubmenu from '../../../common/menus/CategorySubmenu';
import { MENU_ICONS } from '../../../common/menus/menuIcons';
import ConfirmationModal from '../../../common/ConfirmationModal';
import { Button, EmptyState, Note } from '../../../ui';
import { fsIdOf, fsPathOf, folderOf, hasFsTrash, hasSystemTrash, nameOf } from '../../../../storage/fsLibrary';
import { refreshFilesTrashTotals, trashMenuLabel, useFilesTrashTotals } from '../../../../utils/filesTrash';
import FilesTrashDialog from './FilesTrashDialog';
import { RunFileMenuItem } from '../../run/RunControls';
import PathText from '../../../common/PathText';
import FilesUsage from './FilesUsage';
import { middleEllipsis } from '../../../../utils/middleEllipsis';
import { FILE_TYPE_ICONS, FILE_TYPE_NAMES, fileKind } from '../../../../utils/fileTypeIcons';
import NameDialog from '../../../common/modals/NameDialog';
import ViewMenu from './ViewMenu';
import { isSheetDocument } from '../../../../utils/sheets/model.js';
import { plural, revealLabel } from './storageText';
import { FILES_DRAG_TYPE, NOTES_DRAG_TYPE } from './dragTypes';
import { filterListing, isHiddenPath, isPathListed, revealHiddenPath, setShowHiddenFiles, useFilesHidden } from '../../../../utils/filesHidden';

/** Rows rendered beyond the ones in view, each way (the tree renders only what is in view: see windowedRows.js). */
const ROW_BUFFER = 12;
// folders first, then names in natural order ("file2" before "file10"), as the main process lists them
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const TOP = '';                      // the library folder itself
const TOP_LABEL = 'Top level';
const NEW_FOLDER_NAME = 'New folder';
/** The tree's selection, per device: { kind: 'root' | 'folder' | 'file', path } (a file's path, a folder's path, '' for the root). */
const SELECTION_KEY = 'filesTreeSelection';
/** The file just created and being named in place: { id, named } (the one FILES section's handlers share it). */
const pendingNew = { current: null };

/**
 * The FILES section of the Documents sidebar: the files of the folder the user picked, as a tree of folders,
 * like an IDE's explorer - the File System library next to Documents. Every file is listed, with the icon of
 * its type; text files open in the editor (Markdown, or its code mode) and images in the image viewer; a
 * binary file says that opening it is not supported yet (and offers Reveal). Whatever its kind, a file is a
 * file like any other: rename, move, duplicate, delete, drag. "Preview" is offered for Markdown only.
 *
 * Built from the sidebar's own parts - SidebarHeader, CategorySection (a folder: its name - no file count -
 * a collapsible header, inline rename, a drop target), ItemList / ListRow (a file: selection, hover,
 * the active-row marker, drag, inline rename), the shared menus - so a folder behaves like a category and a file
 * like a document row. The vocabulary is the folder's: New File, New Folder, Move to Folder, Rename (the file on
 * disk), Delete (to the system trash; on a server to the folder's own Trash, which the menu opens), Reveal.
 *
 * ONE row is selected at a time - a folder, a file, or the root (the strip under the last row) - and the selection says where
 * new things go: New File and New Folder (the +, the section's menu) create inside the selected folder, beside
 * the selected file, or at the top level for the root or nothing. The target opens, the new item appears where
 * it landed as an inline rename ("Untitled.md", "New folder", the text selected), and a new file opens once it
 * is named. A folder's own menu creates inside that folder. The selection is remembered per device.
 *
 * Keyboard (the tree takes the focus): Up / Down move the selection over the visible rows, Right opens a folder
 * (then steps into it), Left closes it (then steps out to its folder), Enter opens a file or toggles a folder,
 * F2 renames.
 *
 * Hidden files - a name that starts with a dot, and all that is inside such a folder - are left out of the tree
 * and of the Move to Folder targets unless the menu's "Show hidden files" is checked (per device, off by default:
 * src/utils/filesHidden.js). It is a filter of this view only. Shown, their names are in the muted colour. A
 * file or a folder that is given a dot name HERE stays in the tree (it is revealed) instead of vanishing; a
 * folder that holds hidden entries only says so, and offers to show them.
 *
 * Folders are collapsed until opened, and a folder's children are listed (by the main process) only when it is
 * opened. The open part of the tree is ONE flat list of rows of which only those in view are rendered
 * (src/utils/windowedRows.js), so a folder of tens of thousands of files opens and scrolls at once; there is no
 * cap and no "...more" row.
 *
 * What is NOT here, on purpose: sharing, sync, locks and exports (Documents features: they are simply not offered
 * for a file, without a note), and dropping a document here or a file on Documents (the libraries are separate;
 * nothing moves between them by a drag).
 */
export default function FilesSidebar({
  storage,
  view = null,             // which sections the sidebar shows (the View submenu)
  documents: everyDocument = [],   // the folder's files (metadata), any order - the hidden ones too (filtered here)
  folders: everyFolder = [],       // every folder's relative path - the hidden ones too
  onExpandedChange,        // (expanded folders): the page lists the tree as far as it is open
  reveal = null,           // { path, token }: a file opened from elsewhere (a [[file:...]] link) - its folders open and its row is selected
  error = null,            // the listing failed
  currentDocument,
  rightPaneDocument,
  dirtyIds = null,         // Set of ids with edits that are not on disk yet: "M" ("Unsaved changes")
  conflictIds = null,      // ...of which those that also changed outside: "M" in the danger colour
  modifiedIds = null,      // Set of ids changed on disk by another app (the "M" marker)
  collapsed = false,
  onToggleCollapsed,
  onSelectDocument,
  onOpenInRightPane,
  onCreateFile,            // (folder) => Promise<id>: creates "Untitled.md" there, not opened
  onCreateSheet,           // (folder) => Promise<id>: creates "Untitled.jsheet" (an empty sheet) there, not opened
  onExportSheetXlsx,       // (doc): "Export XLSX" of a .jsheet file - the workbook of all its tabs, the file need not be open
  onImportSheet,           // (folder): "Import Sheet" - a CSV (or a .jsheet file) as a new .jsheet file there
  onCreateFolder,          // (parent, name) => Promise<path>
  onRenameDocument,        // (id, newName) => Promise<id | undefined>: where the file is now
  onDuplicateDocument,     // (doc)
  onDeleteDocument,        // (id)
  onMoveDocument,          // (doc, folder)
  onRenameFolder,          // (folder, newName) => Promise<path | null | undefined>: where the folder is now
  onDeleteFolder,          // (folder)
  onPreview,
  onFindInFiles,           // ({ category, library }) | null
  // several rows selected (Cmd / Ctrl-click, Shift-click, the menu's "Select multiple"): 'file:<path>' / 'folder:<path>'
  selectionMode = false,
  selectedKeys = [],
  onToggleSelectionMode,
  onSelectionChange,       // (keys)
  onExitSelection,
  onBulkMove,              // (items, folder) => Promise<{ moved, failed: [{ key, ... }] }>
  onBulkDelete,            // (items) => Promise
}) {
  const { fs } = storage;
  // Delete: the system trash on the desktop (restored there: Put Back, Restore). On a server there is none: the
  // folder has a trash of its own, and the section's menu has it - "Trash", with how much is in it - to restore
  // from, delete for good, or empty (FilesTrashDialog).
  const ownTrash = hasFsTrash();
  const trashTotals = useFilesTrashTotals();
  const [trashOpen, setTrashOpen] = useState(false);
  useEffect(() => { if (ownTrash) refreshFilesTrashTotals(); }, [ownTrash, fs.root]);
  const trashName = ownTrash ? 'the Trash' : fs.remote ? 'the trash of your folder on the server' : 'the system trash';
  const trashRestore = (what) => (ownTrash ? `It is not deleted yet: you can restore ${what} from Trash, in this section's menu (☰).`
    : fs.remote ? `It is not deleted: you can move ${what} back from the .trash folder with a terminal.` : `You can restore ${what} from there.`);
  const [expanded, setExpanded] = useLocalStorage('expandedFileFolders', []);
  // hidden files (dot names): out of the tree unless "Show hidden files" is on, or the entry was named so here
  const hidden = useFilesHidden();
  const { documents, folders } = useMemo(() => filterListing({ documents: everyDocument, folders: everyFolder }, hidden), [everyDocument, everyFolder, hidden]);
  /** The muted name of a hidden entry (the secondary colour on a selected row's tint: muted is too faint there). */
  const hiddenTone = (path, selected) => (isHiddenPath(path) ? (selected ? 'text-os-text-secondary' : 'text-os-text-muted') : null);
  const [scroll, setScroll] = useState({ top: 0, height: 800 }); // the tree's scroll position and height: which rows are rendered
  const [rowHeight, setRowHeight] = useState({ folder: 36, file: 44 });   // measured from the rows (they follow the interface size)
  const [allFolders, setAllFolders] = useState(null);           // every folder of the library, asked for when a Move to Folder menu opens
  const [editingId, setEditingId] = useState(null);
  const [editingFolder, setEditingFolder] = useState(null);
  const [dragged, setDragged] = useState(null);
  const [dragOver, setDragOver] = useState(null);
  const [foreignDrag, setForeignDrag] = useState(false);
  const [newFolderIn, setNewFolderIn] = useState(null);         // parent path while the New Folder dialog is open (Move to Folder > Create New)
  const [moveAfterCreate, setMoveAfterCreate] = useState(null); // the file to move into the folder being created
  const [deleting, setDeleting] = useState(null);               // { kind: 'file' | 'folder', doc?, folder? }
  const [selectAnchor, setSelectAnchor] = useState(null);       // the row a Shift-click range starts from
  const [bulkDeleting, setBulkDeleting] = useState(null);       // the selection being confirmed for the trash
  const menuTrigger = useRef(null);
  const { contextMenu, contextMenuRef, openContextMenu, closeContextMenu } = useContextMenu();
  const { isOpen: menuOpen, position: menuPosition, menuRef, openMenu, closeMenu } = useDropdownMenu();

  // the tree: files by folder, sub-folders by parent, and the number of files below each folder
  const tree = useMemo(() => {
    const filesIn = new Map();
    const childrenOf = new Map();
    const all = new Set(folders);
    for (const doc of documents) {
      const folder = doc.category || TOP;
      if (!filesIn.has(folder)) filesIn.set(folder, []);
      filesIn.get(folder).push(doc);
      for (let f = folder; f; f = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '') all.add(f);
    }
    for (const folder of all) {
      const parent = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : TOP;
      if (!childrenOf.has(parent)) childrenOf.set(parent, []);
      childrenOf.get(parent).push(folder);
    }
    for (const list of childrenOf.values()) list.sort((a, b) => natural.compare(nameOf(a), nameOf(b)));
    for (const list of filesIn.values()) list.sort((a, b) => natural.compare(a.title, b.title));
    return { filesIn, childrenOf, all: Array.from(all).sort((a, b) => natural.compare(a, b)), folderSet: all, paths: new Set(documents.map((d) => d.path)), byPath: new Map(documents.map((d) => [d.path, d])) };
  }, [documents, folders]);

  // (the page lists the tree as far as it is open: it is told whenever a folder opens or closes)
  const applyExpanded = (next) => { setExpanded(next); onExpandedChange?.(next); };
  const toggle = (folder) => applyExpanded(expanded.includes(folder) ? expanded.filter((f) => f !== folder) : [...expanded, folder]);
  /** Open a folder and every folder above it (so a row inside it is in view). */
  const expand = (folder) => {
    if (!folder) return;
    const missing = [];
    for (let f = folder; f; f = folderOf(f)) if (!expanded.includes(f)) missing.push(f);
    if (missing.length) applyExpanded([...expanded, ...missing]);
  };

  // --- the rows: the open part of the tree as ONE flat list, top to bottom, of which only what is in view is rendered
  const flatRows = useMemo(() => {
    const rows = [];
    const walk = (folder, depth) => {
      for (const child of tree.childrenOf.get(folder) || []) {
        rows.push({ kind: 'folder', id: child, depth });
        if (expanded.includes(child)) walk(child, depth + 1);
      }
      for (const doc of tree.filesIn.get(folder) || []) rows.push({ kind: 'file', id: doc.path, depth });
    };
    walk(TOP, 0);
    return rows;
  }, [tree, expanded]);
  const offsets = useMemo(() => rowOffsets(flatRows.length, (i) => (flatRows[i].kind === 'folder' ? rowHeight.folder : rowHeight.file)), [flatRows, rowHeight]);
  // (more rows than an element can be high - hundreds of thousands of files: the scroll space is scaled, as the
  // Sheet grid's is - windowedRows.js scrollScale; under that nothing changes)
  const scale = useMemo(() => scrollScale(offsets[flatRows.length], scroll.height, scrollHeightCap()), [offsets, flatRows.length, scroll.height]);
  const virtualTop = scale.toVirtual(scroll.top);
  const shift = virtualTop - (scale.scaled ? scroll.top : virtualTop);
  const range = visibleRange(offsets, virtualTop, scroll.height, ROW_BUFFER);
  const visibleRows = () => flatRows;
  // --- the selection: one row - a folder, a file, or the root - and the keyboard: the shared tree hook ---------
  const nav = useTreeSelection({
    storageKey: SELECTION_KEY,
    hasRoot: true,
    // (a remembered selection whose row is gone - renamed elsewhere, deleted - is no selection)
    isValid: (row) => (row.kind === 'folder' ? tree.folderSet.has(row.id) : row.kind === 'file' ? tree.paths.has(row.id) : false),
    getRows: visibleRows,
    // (a row that is not rendered is scrolled to by its place in the list)
    revealRow: (row, el) => {
      const index = flatRows.findIndex((r) => r.kind === row.kind && r.id === row.id);
      if (index >= 0) { const now = scale.toVirtual(el.scrollTop); const top = scrollTopToReveal(offsets, index, now, el.clientHeight); if (top !== now) el.scrollTop = scale.scaled ? Math.round(scale.toPhysical(top)) : top; }
    },
    isContainer: (row) => row.kind === 'folder',
    isExpanded: (row) => expanded.includes(row.id),
    toggle: (row) => toggle(row.id),
    parentOf: (row) => (folderOf(row.id) ? { kind: 'folder', id: folderOf(row.id) } : null),
    onOpen: (row) => onSelectDocument?.({ id: fsIdOf(row.id) }),
    onRename: (row) => { if (selectionMode) return; if (row.kind === 'folder') setEditingFolder(row.id); else setEditingId(fsIdOf(row.id)); },
    // while several rows are being selected, Space ticks the row the keys are on
    onSpace: (row) => {
      if (!selectionMode) return false;
      const key = `${row.kind}:${row.id}`;
      setSelectAnchor(key);
      onSelectionChange?.(selectedKeys.includes(key) ? selectedKeys.filter((k) => k !== key) : [...selectedKeys, key]);
      return true;
    },
  });
  const selection = nav.selection ? { kind: nav.selection.kind, path: nav.selection.id } : null;
  const { isSelected, select } = nav;
  // A file opened from a link (`reveal`): the folders above it open - the page then lists them - and once its
  // row is there it becomes the selection, which also scrolls it into view. Asked once per token.
  const revealed = useRef(0);
  const revealToken = reveal?.token || 0;
  const revealPath = reveal?.path || '';
  const revealListed = !!revealPath && tree.paths.has(revealPath);
  useEffect(() => {
    if (!revealPath || revealed.current === revealToken) return;
    if (!revealListed) { expand(folderOf(revealPath)); return; }
    revealed.current = revealToken;
    select('file', revealPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- expand and select are this render's; the effect is about the token and the row being listed
  }, [revealToken, revealPath, revealListed]);
  /** Where New File / New Folder create: the selected folder, the selected file's folder, else the top level. */
  const targetFolder = !selection ? TOP : selection.kind === 'folder' ? selection.path : selection.kind === 'file' ? folderOf(selection.path) : TOP;
  const targetLabel = targetFolder ? ` in ${middleEllipsis(`${targetFolder}/`, 20)}` : '';
  // --- several rows: Cmd / Ctrl-click, Shift-click; while selecting, a plain click ticks the row ------------------
  const isChecked = (key) => selectionMode && selectedKeys.includes(key);
  /** A click on a row as a selection click: true when it was one (the row then does nothing else). */
  const selectionClick = (e, kind, path) => {
    if (!onSelectionChange) return false;
    const next = multiSelectClick({ event: e, id: `${kind}:${path}`, selected: selectionMode ? selectedKeys : [], selecting: selectionMode, anchor: selectionMode ? selectAnchor : null, order: () => flatRows.map((r) => `${r.kind}:${r.id}`) });
    if (!next) return false;
    setSelectAnchor(next.anchor);
    select(kind, path);
    onSelectionChange(next.selected);
    return true;
  };
  /** A right-click: on a ticked row the menu is the selection's; on another row the selection becomes that row. */
  /** Every folder of the library, for a Move to Folder menu (the tree lists only the open ones). */
  const loadAllFolders = () => { storage.listFolders?.().then((list) => { if (Array.isArray(list)) setAllFolders(list); }); };
  const selectionMenu = (e, kind, path) => {
    const key = `${kind}:${path}`;
    loadAllFolders();
    if (isChecked(key)) { openContextMenu(e, 'bulk', null); return true; }
    if (selectionMode && selectedKeys.length > 0) { setSelectAnchor(key); onSelectionChange?.([key]); }
    return false;
  };
  // what the selection's menu acts on: the ticked rows that are not inside a ticked folder
  const bulkItems = topLevelSelection(selectionMode ? selectedKeys : []);
  const bulkFolders = bulkItems.filter((i) => i.kind === 'folder');
  const bulkFiles = bulkItems.filter((i) => i.kind === 'file');
  const bulkParents = new Set(bulkItems.map((i) => folderOf(i.path)));
  // a folder to move them to: not a selected folder nor one inside it, and not where they all are already
  const knownFolders = allFolders ? allFolders.filter((f) => isPathListed(f, hidden)) : tree.all;
  const bulkTargets = [TOP_LABEL, ...knownFolders].filter((f) => {
    const target = f === TOP_LABEL ? TOP : f;
    if (bulkFolders.some((x) => target === x.path || target.startsWith(`${x.path}/`))) return false;
    return !(bulkParents.size === 1 && bulkParents.has(target));
  });
  /** "2 files and 1 folder (with 8,170 files inside)": the counts are the main process's (asked when the confirmation opens). */
  const bulkSummaryOf = (count) => [bulkFiles.length ? countOf(bulkFiles.length, 'file') : '', bulkFolders.length ? `${countOf(bulkFolders.length, 'folder')}${count ? ` (with ${count.capped ? 'at least ' : ''}${countOf(count.inside, 'file')} inside)` : ''}` : ''].filter(Boolean).join(' and ');

  const selectionLabel = !selection ? '' : selection.kind === 'root' ? 'The folder itself' : selection.kind === 'folder' ? `Folder ${selection.path}` : `File ${selection.path}`;

  // --- drag and drop: a file onto a folder of THIS library --------------------------------
  const isOurDrag = (e) => !!dragged || Array.from(e.dataTransfer?.types || []).includes(FILES_DRAG_TYPE);
  const isNoteDrag = (e) => Array.from(e.dataTransfer?.types || []).includes(NOTES_DRAG_TYPE);
  const dropProps = (folder) => ({
    isDragOver: dragOver === folder,
    onDragOver: (e) => {
      if (!isOurDrag(e)) return;      // a document: not a move (the section says so, see onSectionDragOver)
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDragOver(folder);
    },
    onDragLeave: () => setDragOver(null),
    onDrop: async (e) => {
      e.preventDefault();
      setDragOver(null);
      const doc = dragged;
      setDragged(null);
      if (doc && (doc.category || TOP) !== folder) await onMoveDocument?.(doc, folder);
    },
  });
  const onSectionDragOver = (e) => {
    if (isNoteDrag(e)) { e.dataTransfer.dropEffect = 'none'; setForeignDrag(true); }
  };

  // --- creating in place ----------------------------------------------------------------------------------------
  /** A new "Untitled.md" in `folder`: the folder opens, the file is selected and named in place; it opens once named. */
  // (`sheet`: "Untitled.jsheet" - an empty sheet - in place of "Untitled.md"; named in place the same way)
  const createFileIn = async (folder, { sheet = false } = {}) => {
    expand(folder);
    const id = await (sheet ? onCreateSheet : onCreateFile)?.(folder || TOP);
    if (!id) return;
    pendingNew.current = { id, named: false };
    select('file', fsPathOf(id));
    setEditingId(id);
  };
  /** A new "New folder" in `parent` (a free name is found), selected and named in place. */
  const createFolderIn = async (parent) => {
    expand(parent);
    let created = null;
    for (let n = 1; n <= 50 && !created; n++) {
      try { created = await onCreateFolder?.(parent || TOP, n === 1 ? NEW_FOLDER_NAME : `${NEW_FOLDER_NAME} ${n}`); } catch (e) { if (e?.code !== 'exists') return; }
      if (created === undefined) return;
    }
    if (!created) return;
    select('folder', created);
    setEditingFolder(created);
  };
  const openNamed = (id) => { select('file', fsPathOf(id)); onSelectDocument?.({ id }); };

  // --- rows -------------------------------------------------------------------------------
  const itemListProps = (depth) => ({
    draggable: !selectionMode,
    selectionMode,
    isItemSelected: (doc) => isChecked(`file:${doc.path}`),
    getItemSelectId: (doc) => `file:${doc.path}`,
    onDragStart: (doc, e) => { setDragged(doc); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(FILES_DRAG_TYPE, doc.id); },
    onDragEnd: () => { setDragged(null); setDragOver(null); },
    renderItem: (doc) => {
      const inLeft = currentDocument?.id === doc.id;
      const inRight = rightPaneDocument?.id === doc.id;
      const tone = inLeft ? 'text-os-blue' : inRight ? 'text-(--chart-good)' : null;
      // the file's kind by its extension (src/utils/fileTypeIcons.js): its icon, in the row's colours
      const kind = fileKind(doc.title);
      const TypeIcon = FILE_TYPE_ICONS[kind];
      if (editingId === doc.id) {
        return (
          <div className="flex items-center gap-2" data-testid="files-file-editing" data-file-path={doc.path}>
            <TypeIcon size={14} className="text-os-text-muted shrink-0" aria-hidden="true" />
            <InlineEdit
              value={doc.title}
              selectBaseName
              onSave={async (name) => {
                // (a file just created is opened once it has its name; `named` is set before the rename is
                // awaited, so the end of the editing below does not open it under its first name too)
                const created = pendingNew.current && pendingNew.current.id === doc.id ? pendingNew.current : null;
                if (created) created.named = true;
                // (a file just created is given its name: "script.py" stays "script.py", a bare "Plan" is "Plan.md")
                const newId = await onRenameDocument?.(doc.id, name, created ? { newFile: true } : undefined);
                // (named with a dot while hidden files are not shown: it stays in the tree instead of vanishing)
                if (newId) revealHiddenPath(fsPathOf(newId));
                if (isSelected('file', doc.path) && newId) select('file', fsPathOf(newId));
                if (created) { pendingNew.current = null; openNamed(newId || doc.id); }
              }}
              onCancel={() => setEditingId(null)}
              isEditing={true}
              onEditingChange={(editing) => {
                if (editing) return;
                setEditingId(null);
                const created = pendingNew.current && pendingNew.current.id === doc.id ? pendingNew.current : null;
                if (created && !created.named) { pendingNew.current = null; openNamed(doc.id); }   // kept as "Untitled.md"
                nav.refocus();
              }}
              className="flex-1"
              inputClassName="text-sm"
            />
          </div>
        );
      }
      return (
        <div className="flex items-center justify-between" data-testid="files-file" data-file-type={kind} data-file-path={doc.path} data-key={`file:${doc.path}`} data-selected={String(isSelected('file', doc.path))} data-hidden={isHiddenPath(doc.path) ? 'true' : undefined}>
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className="shrink-0 flex" title={FILE_TYPE_NAMES[kind]} data-testid="files-file-icon">
              <TypeIcon size={14} className={tone || 'text-os-text-muted'} aria-hidden="true" />
            </span>
            <NameText name={doc.title} title={doc.path} className={`text-sm ${tone || hiddenTone(doc.path, isSelected('file', doc.path) || isChecked(`file:${doc.path}`)) || 'text-os-text-primary'}`} />
          </div>
          {/* ONE marker: "M" = this file changed - it has unsaved edits here, or it was changed outside Jacarium, or
              both (then its Keep mine / Reload theirs notice is up, and the "M" is in the danger colour). The tooltip
              says which. It goes when the file is saved, and when an outside change has been seen (the file opened). */}
          {(() => {
            const unsaved = !!dirtyIds?.has(doc.id); const outside = !!modifiedIds?.has(doc.id) || (unsaved && !!conflictIds?.has(doc.id));
            if (!unsaved && !outside) return null;
            const label = unsaved && outside ? 'Unsaved changes · also changed outside Jacarium' : unsaved ? 'Unsaved changes' : 'Changed outside Jacarium';
            return <span className={`shrink-0 text-xs font-semibold ${unsaved && outside ? 'text-(--chart-bad)' : 'text-(--chart-warn)'}`} title={label} aria-label={label} data-testid="files-modified" data-change={unsaved && outside ? 'both' : unsaved ? 'unsaved' : 'outside'}>M</span>;
          })()}
        </div>
      );
    },
    getItemClassName: (doc) => {
      const inLeft = currentDocument?.id === doc.id;
      const inRight = rightPaneDocument?.id === doc.id;
      // the open document keeps its own marker (as in the Documents section); any other selected row has the
      // shared selected-row look
      // while several rows are being selected the highlight is the ticked rows' (the row the keys are on has a ring)
      if (selectionMode) {
        return `group relative px-4 py-3 cursor-pointer transition-colors border-l-4 ${isChecked(`file:${doc.path}`) ? SELECTED_ROW : 'hover:bg-os-card-secondary border-transparent'} ${isSelected('file', doc.path) ? 'ring-1 ring-inset ring-os-blue/40' : ''}`;
      }
      return `group relative px-4 py-3 cursor-pointer transition-colors border-l-4 ${
        inLeft && inRight ? `${SELECTED_BAR} bg-(--status-info-bg)`
          : inRight ? 'bg-(--status-success-bg) border-(--chart-good)'
            : inLeft ? `bg-(--status-info-bg) ${SELECTED_BAR}`
              : isSelected('file', doc.path) ? SELECTED_ROW
                : 'hover:bg-os-card-secondary border-transparent'}`;
    },
    getItemStyle: () => ({ paddingLeft: `calc(1rem + ${depth} * 0.875rem)` }),
    onItemClick: (doc, e) => {
      if (selectionClick(e, 'file', doc.path)) return;
      select('file', doc.path);
      onSelectDocument?.(doc);
    },
    onItemDoubleClick: (doc, e) => { e.stopPropagation(); if (!selectionMode) setEditingId(doc.id); },
    onItemContextMenu: (doc, e) => {
      if (selectionMenu(e, 'file', doc.path)) return;
      select('file', doc.path);
      openContextMenu(e, 'file', doc);
    },
    isItemActive: (doc) => currentDocument?.id === doc.id,
  });

  // (a folder's row is its header alone: what is inside it are rows of their own in the flat list)
  const renderFolder = (folder, depth) => {
    const isExpanded = expanded.includes(folder);
    return (
      <CategorySection
        key={folder}
        categoryName={folder}
        label={nameOf(folder)}
        depth={depth}
        folder
        muted={isHiddenPath(folder)}
        // (no file count on a folder row: the icon and the name, as an IDE's explorer)
        showCount={false}
        items={[]}
        isExpanded={isExpanded}
        isSelected={isSelected('folder', folder)}
        dataKey={`folder:${folder}`}
        isChecked={selectionMode ? isChecked(`folder:${folder}`) : undefined}
        // (while selecting, the name ticks the folder; the chevron still opens it)
        onChevronClick={selectionMode ? () => toggle(folder) : undefined}
        onToggle={(e) => { if (selectionClick(e, 'folder', folder)) return; select('folder', folder); toggle(folder); }}
        onRename={async (name) => {
          const now = await onRenameFolder?.(folder, name);
          if (now) revealHiddenPath(now);   // (a dot name: the folder stays in the tree)
          if (now && isSelected('folder', folder)) select('folder', now);
        }}
        onContextMenu={(name, e) => { if (selectionMenu(e, 'folder', name)) return; select('folder', name); openContextMenu(e, 'folder', name); }}
        isEditing={editingFolder === folder}
        onEditingChange={(editing) => { setEditingFolder(editing ? folder : null); if (!editing) nav.refocus(); }}
        testId="files-folder"
        {...dropProps(folder)}
      />
    );
  };

  // the window follows the tree's size, and the rows' real heights (which follow the interface size)
  useLayoutEffect(() => {
    const el = document.querySelector('[data-testid="files-tree"]');
    if (!el) return undefined;
    const measure = () => {
      setScroll((prev) => (prev.top === el.scrollTop && prev.height === el.clientHeight ? prev : { top: el.scrollTop, height: el.clientHeight }));
      const folderRow = el.querySelector('[data-testid="files-folder"]'); const fileRow = el.querySelector('.sc-row');
      const folderHeight = folderRow ? folderRow.getBoundingClientRect().height : 0; const fileHeight = fileRow ? fileRow.getBoundingClientRect().height : 0;
      setRowHeight((prev) => {
        const next = { folder: folderHeight > 0 ? folderHeight : prev.folder, file: fileHeight > 0 ? fileHeight : prev.file };
        return Math.abs(next.folder - prev.folder) < 0.25 && Math.abs(next.file - prev.file) < 0.25 ? prev : next;
      });
    };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [collapsed, flatRows.length, range.start]);

  const moveTargets = (doc) => [TOP_LABEL, ...knownFolders].filter((f) => (f === TOP_LABEL ? TOP : f) !== (doc.category || TOP));
  const menuTarget = contextMenu.target;
  const empty = !error && documents.length === 0 && tree.all.length === 0;
  // (nothing to list, but the folder is not empty: all it has is hidden)
  const onlyHidden = empty && (everyDocument.length > 0 || everyFolder.length > 0);
  const rootSelected = isSelected('root', TOP);

  return (
    <div className="flex flex-col h-full overflow-hidden border-t border-os-border bg-os-card" data-testid="files-section" onDragOver={onSectionDragOver} onDragLeave={() => setForeignDrag(false)} onDrop={() => setForeignDrag(false)}>
      <SidebarHeader
        title="Files"
        icon={Folder}
        testId="files-header"
        collapsed={collapsed}
        onToggleCollapsed={onToggleCollapsed}
        addTitle={`New file${targetLabel || ' in Files'}`}
        onAddClick={fs.missing ? undefined : () => createFileIn(targetFolder)}
        // (the + offers both: a file, or a sheet - a .jsheet file - in the same folder)
        addMenu={fs.missing || !onCreateSheet ? null : [
          { id: 'new-file', label: 'New File', Icon: MENU_ICONS.newDocument, onSelect: () => createFileIn(targetFolder) },
          { id: 'new-sheet', label: 'New Sheet', Icon: MENU_ICONS.newSheet, onSelect: () => createFileIn(targetFolder, { sheet: true }) },
        ]}
        onMenuClick={(e) => { menuTrigger.current = e.currentTarget; if (ownTrash) refreshFilesTrashTotals(); openMenu(e, { align: 'right' }); }}
      />

      {!collapsed && (
        <>
          <SelectableTree
            treeProps={nav.treeProps}
            aria-label="Files tree"
            // (the empty area under the rows is the folder itself; while several rows are selected a click there ends that)
            onClick={(e) => { if (e.target !== e.currentTarget) return; if (selectionMode) onExitSelection?.(); else select('root', TOP); }}
            className="flex flex-col bg-os-card"
            data-file-list="true"
            data-select-scope="files"
            data-testid="files-tree"
            data-row-count={flatRows.length}
            onScroll={(e) => { const el = e.currentTarget; setScroll((prev) => (prev.top === el.scrollTop && prev.height === el.clientHeight ? prev : { top: el.scrollTop, height: el.clientHeight })); }}
            // (a drag near the top or bottom edge scrolls the list: rows that are not rendered yet come into reach)
            onDragOver={(e) => { const el = e.currentTarget; const box = el.getBoundingClientRect(); if (e.clientY < box.top + 28) el.scrollTop -= 16; else if (e.clientY > box.bottom - 28) el.scrollTop += 16; }}
          >
            <span className="sr-only" role="status" aria-live="polite" data-testid="files-selection-announce">{selectionLabel}</span>
            {foreignDrag && (
              <Note className="m-2" testId="files-foreign-drag">Documents and Files are separate libraries. Dragging a document here does not move it.</Note>
            )}
            {fs.missing ? (
              <EmptyState
                compact icon={FolderX} testId="files-missing" className="w-full min-w-0 [&>p]:w-full [&>p]:min-w-0"
                title="Folder not found"
                description={(
                  <>
                    <PathText path={fs.root} max={30} testId="files-missing-path" className="mb-1 justify-center" />
                    is not available (a disk that is not connected, or a folder that was moved). Its open tabs are kept.
                  </>
                )}
                action={(
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button size="sm" variant="primary" onClick={storage.chooseFolder} data-testid="files-locate">Locate…</Button>
                    <Button size="sm" onClick={storage.toggleFiles} data-testid="files-close">Close</Button>
                  </div>
                )}
              />
            ) : error ? (
              <Note tone="warning" className="m-2" testId="files-error">{error.message || 'The folder could not be read.'}</Note>
            ) : onlyHidden ? (
              <EmptyState
                compact icon={Folder} testId="files-only-hidden"
                title="Only hidden files"
                description="To see them, choose Show hidden files in this section's menu (☰)."
                action={<Button size="sm" variant="primary" onClick={() => createFileIn(TOP)}>New File</Button>}
              />
            ) : empty ? (
              <EmptyState
                compact icon={Folder} testId="files-empty"
                title="No files yet"
                description={fs.remote ? 'Your folder on this server is empty. Create a file; what you run and the terminals work in this folder.' : 'Create a file, or open a folder that has some.'}
                action={(
                  <div className="flex items-center justify-center gap-2">
                    <Button size="sm" variant="primary" onClick={() => createFileIn(TOP)}>New File</Button>
                    {!fs.remote && <Button size="sm" onClick={storage.chooseFolder}>Open a folder…</Button>}
                  </div>
                )}
              />
            ) : (
              <>
                {/* only the rows in view (and a few around them) are in the page: two spacers stand for the rest */}
                <div aria-hidden="true" className="shrink-0" style={{ height: Math.max(0, offsets[range.start] - shift) }} data-testid="files-rows-before" />
                {flatRows.slice(range.start, range.end).map((row) => (row.kind === 'folder'
                  ? renderFolder(row.id, row.depth)
                  : <ItemList key={`file:${row.id}`} className="shrink-0" items={[tree.byPath.get(row.id)]} {...itemListProps(row.depth)} />))}
                <div aria-hidden="true" className="shrink-0" style={{ height: Math.max(0, scale.height - (offsets[range.end] - shift)) }} data-testid="files-rows-after" />
                {/* The folder itself: the strip under the last row is always there, however long the tree is. A click
                    selects the root (new items then go to the top level), a file dropped here moves to the top level.
                    Selected, it looks as it does at rest - the list's own surface (no row is marked, the + and the
                    menu name the target); only a file dragged over it tints it, as a folder row under a drag. */}
                <div
                  className={`flex-1 min-h-8 shrink-0 transition-colors ${dragOver === TOP ? 'bg-os-blue/20' : ''}`}
                  title="The folder itself: new files and folders go to the top level"
                  onClick={() => { if (selectionMode) onExitSelection?.(); else select('root', TOP); }}
                  {...dropProps(TOP)}
                  isDragOver={undefined}
                  data-testid="files-root"
                  data-selected={String(rootSelected)}
                  aria-current={rootSelected ? 'true' : undefined}
                />
              </>
            )}
          </SelectableTree>
        </>
      )}

      {/* a file's or a folder's menu */}
      <ContextMenu ref={contextMenuRef} isVisible={contextMenu.visible} x={contextMenu.x} y={contextMenu.y} onClose={closeContextMenu} label={contextMenu.type === 'bulk' ? 'Selection actions' : contextMenu.type === 'folder' ? 'Folder actions' : 'File actions'} testId="files-context-menu">
        {/* the selection's menu: what applies to files and folders alike - move, and the trash */}
        {contextMenu.type === 'bulk' && (
          <>
            <div data-testid="bulk-menu-count"><ContextMenuLabel label={`${selectedKeys.length} selected`} /></div>
            {bulkTargets.length > 0 ? (
              <CategorySubmenu
                label="Move to Folder"
                icon={MENU_ICONS.moveToFolder}
                categories={bulkTargets}
                labelOf={(folder) => middleEllipsis(folder, 34)}
                searchPlaceholder="Search folders..."
                emptyMessage="No folders found"
                testId="files-bulk-move"
                onSelect={async (folder) => {
                  closeContextMenu();
                  const result = await onBulkMove?.(bulkItems, folder === TOP_LABEL ? TOP : folder);
                  // (what could not be moved stays selected; the page says which and why)
                  if (result && result.failed.length) onSelectionChange?.(result.failed.map((f) => f.key)); else onExitSelection?.();
                }}
              />
            ) : (
              <ContextMenuItem action="moveToFolder" label="Move to Folder" disabled title="There is no other folder to move the selection to" onClick={() => {}} testId="files-bulk-move" />
            )}
            <ContextMenuDivider />
            <ContextMenuItem action="delete" danger label="Delete" disabled={bulkItems.length === 0} onClick={async () => { closeContextMenu(); const items = bulkItems; const count = bulkFolders.length ? await storage.countPaths?.(bulkFolders.map((f) => f.path)) : null; setBulkDeleting({ items, summary: bulkSummaryOf(count) }); }} testId="files-bulk-delete" />
          </>
        )}
        {contextMenu.type === 'file' && menuTarget && (
          <>
            {/* (a file that is not Markdown is not opened yet: its menu is the file-system actions) */}
            {menuTarget.kind !== 'binary' && (rightPaneDocument?.id === menuTarget.id
              ? <ContextMenuItem action="openLeft" label="Open in Left Side" onClick={() => { onSelectDocument?.(menuTarget); closeContextMenu(); }} />
              : <ContextMenuItem action="openRight" label="Open in Right Side" onClick={() => { onOpenInRightPane?.(menuTarget); closeContextMenu(); }} />)}
            <RunFileMenuItem path={fsPathOf(menuTarget.id)} onDone={closeContextMenu} />
            <ContextMenuItem action="duplicate" label="Duplicate" onClick={() => { onDuplicateDocument?.(menuTarget); closeContextMenu(); }} testId="files-duplicate" />
            <ContextMenuItem action="findInFiles" label="Find in Files" onClick={() => { onFindInFiles?.(null); closeContextMenu(); }} />
            <CategorySubmenu
              label="Move to Folder"
              icon={MENU_ICONS.moveToFolder}
              categories={moveTargets(menuTarget)}
              labelOf={(folder) => middleEllipsis(folder, 34)}
              searchPlaceholder="Search folders..."
              emptyMessage="No folders found"
              testId="files-move-to-folder"
              onSelect={async (folder) => { closeContextMenu(); await onMoveDocument?.(menuTarget, folder === TOP_LABEL ? TOP : folder); }}
              onCreateNew={() => { setMoveAfterCreate(menuTarget); setNewFolderIn(TOP); closeContextMenu(); }}
            />
            <ContextMenuDivider />
            {menuTarget.markdown !== false && <ContextMenuItem action="preview" label="Preview" onClick={() => { onSelectDocument?.(menuTarget); setTimeout(() => onPreview?.(menuTarget), 50); closeContextMenu(); }} />}
            <ContextMenuItem action="rename" label="Rename" onClick={() => { setEditingId(menuTarget.id); closeContextMenu(); }} testId="files-rename" />
            {!fs.remote && <ContextMenuItem action="revealInFolder" label={revealLabel()} onClick={() => { storage.reveal('fs', menuTarget.id); closeContextMenu(); }} />}
            {onExportSheetXlsx && isSheetDocument(menuTarget.id) && (
              <>
                <ContextMenuDivider />
                <ContextMenuItem action="exportXlsx" label="Export XLSX" onClick={() => { const doc = menuTarget; closeContextMenu(); onExportSheetXlsx(doc); }} testId="files-export-xlsx" />
              </>
            )}
            <ContextMenuDivider />
            <ContextMenuItem action="delete" danger label="Delete File" onClick={() => { setDeleting({ kind: 'file', doc: menuTarget }); closeContextMenu(); }} testId="files-delete" />
          </>
        )}
        {contextMenu.type === 'folder' && menuTarget != null && (
          <>
            {/* (a folder's own menu creates inside that folder) */}
            <ContextMenuItem action="newDocument" label="New File" onClick={() => { closeContextMenu(); createFileIn(menuTarget); }} testId="files-folder-new-file" />
            {onCreateSheet && <ContextMenuItem action="newSheet" label="New Sheet" onClick={() => { closeContextMenu(); createFileIn(menuTarget, { sheet: true }); }} testId="files-folder-new-sheet" />}
            <ContextMenuItem action="newFolder" label="New Folder" onClick={() => { closeContextMenu(); createFolderIn(menuTarget); }} testId="files-folder-new-folder" />
            <ContextMenuItem action="findInFiles" label="Find in Files" onClick={() => { onFindInFiles?.({ category: menuTarget, library: 'fs' }); closeContextMenu(); }} />
            <ContextMenuDivider />
            <ContextMenuItem action="rename" label="Rename Folder" onClick={() => { setEditingFolder(menuTarget); closeContextMenu(); }} testId="files-rename-folder" />
            {!fs.remote && <ContextMenuItem action="revealInFolder" label={revealLabel()} onClick={() => { storage.reveal('fs', menuTarget); closeContextMenu(); }} />}
            <ContextMenuDivider />
            <ContextMenuItem action="delete" danger label="Delete Folder" onClick={async () => { const folder = menuTarget; closeContextMenu(); const count = await storage.countPaths?.([folder]); setDeleting({ kind: 'folder', folder, count }); }} testId="files-delete-folder" />
          </>
        )}
      </ContextMenu>

      {/* the section's menu: New File / New Folder go where the selection is (the label says where) */}
      <HamburgerMenu isOpen={menuOpen} position={menuPosition} onClose={closeMenu} ref={menuRef}>
        <HamburgerMenuItem icon={MENU_ICONS.newDocument} label={`New File${targetLabel}`} disabled={fs.missing} onClick={() => { closeMenu(); createFileIn(targetFolder); }} />
        {onCreateSheet && <HamburgerMenuItem icon={MENU_ICONS.newSheet} label={`New Sheet${targetLabel}`} disabled={fs.missing} onClick={() => { closeMenu(); createFileIn(targetFolder, { sheet: true }); }} />}
        <HamburgerMenuItem icon={MENU_ICONS.newFolder} label={`New Folder${targetLabel}`} disabled={fs.missing} onClick={() => { closeMenu(); createFolderIn(targetFolder); }} />
        <HamburgerMenuDivider />
        <HamburgerMenuItem icon={MENU_ICONS.selectMultiple} label={selectionMode ? 'Cancel selection' : 'Select multiple'} disabled={fs.missing} onClick={() => { onToggleSelectionMode?.(); closeMenu(); }} />
        <HamburgerMenuItem icon={MENU_ICONS.findInFiles} label="Find in Files" onClick={() => { onFindInFiles?.(null); closeMenu(); }} />
        {onImportSheet && <HamburgerMenuItem icon={MENU_ICONS.import} label={`Import Sheet (CSV)${targetLabel}`} disabled={fs.missing} onClick={() => { closeMenu(); onImportSheet(targetFolder); }} />}
        <ViewMenu view={view} onDone={closeMenu} />
        {/* (a checked row, as the View submenu's: names that start with a dot, off by default, kept per device) */}
        <ContextMenuItem checked={hidden.show} label="Show hidden files" title="Files and folders whose name starts with a dot" onClick={() => { setShowHiddenFiles(!hidden.show); closeMenu(); }} testId="files-show-hidden" />
        <HamburgerMenuDivider />
        {/* the folder: this section's own actions */}
        {/* (on a server the folder is the one the server gives the user: nothing to choose, no file manager to show it in) */}
        {!fs.remote && <HamburgerMenuItem icon={MENU_ICONS.chooseFolder} label="Change folder…" onClick={() => { storage.chooseFolder(); closeMenu(); }} />}
        {!fs.remote && <HamburgerMenuItem icon={MENU_ICONS.revealInFolder} label={revealLabel()} disabled={fs.missing} onClick={() => { storage.reveal('fs'); closeMenu(); }} />}
        <HamburgerMenuItem icon={MENU_ICONS.closeFolder} label="Close folder" onClick={() => { storage.toggleFiles(); closeMenu(); }} />
        {/* (a server: what Delete moved away - the row says how much that is: "Trash · 12 items, 340 MB") */}
        {ownTrash && <ContextMenuItem action="delete" label={trashMenuLabel(trashTotals)} disabled={fs.missing} onClick={() => { closeMenu(); setTrashOpen(true); }} testId="files-open-trash" />}
        {/* (the desktop app: the same row, without a count - it opens the system's Trash, where Delete put things) */}
        {!ownTrash && !fs.remote && hasSystemTrash() && <ContextMenuItem action="delete" label="Trash" onClick={() => { closeMenu(); storage.openTrash?.(); }} testId="files-open-system-trash" />}
        <HamburgerMenuDivider />
        <div className="px-4 py-2 max-w-64 text-xs text-os-text-muted" data-testid="files-menu-folder-line">
          <PathText path={fs.root} prefix="Folder: " max={20} testId="files-menu-folder" />
          {fs.remote && <FilesUsage load={storage.usage} />}
        </div>
      </HamburgerMenu>

      {/* (Move to Folder > Create New asks for the new folder's name: the file moves into it once it exists) */}
      <NameDialog
        isOpen={newFolderIn !== null}
        title="New Folder"
        label="Folder name"
        hint={`Inside ${middleEllipsis(newFolderIn ? `${newFolderIn}/` : (fs.root || 'the folder'), 44)}`}
        confirmText="Create Folder"
        testId="files-new-folder"
        onClose={() => { setNewFolderIn(null); setMoveAfterCreate(null); }}
        onConfirm={async (name) => {
          const created = await onCreateFolder?.(newFolderIn || TOP, name);
          if (created) revealHiddenPath(created);
          if (newFolderIn) expand(newFolderIn);
          if (moveAfterCreate && created) await onMoveDocument?.(moveAfterCreate, created);
        }}
      />

      {ownTrash && trashOpen && <FilesTrashDialog isOpen={true} onClose={() => setTrashOpen(false)} onChanged={() => storage.refresh?.()} />}

      {bulkDeleting && (
        <ConfirmationModal
          isOpen={true}
          onClose={() => setBulkDeleting(null)}
          onConfirm={async () => {
            const { items } = bulkDeleting;
            setBulkDeleting(null);
            await onBulkDelete?.(items);
            onExitSelection?.();
            if (ownTrash) refreshFilesTrashTotals();
          }}
          title="Delete Selected"
          message={`Move ${bulkDeleting.summary || 'the selection'} to ${trashName}?\n\n${trashRestore('them')}`}
          confirmText="Move to Trash"
          dangerous={true}
        />
      )}

      {deleting && (
        <ConfirmationModal
          isOpen={true}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const target = deleting;
            setDeleting(null);
            if (target.kind === 'file') await onDeleteDocument?.(target.doc.id); else await onDeleteFolder?.(target.folder);
            if (ownTrash) refreshFilesTrashTotals();
          }}
          title={deleting.kind === 'file' ? 'Delete File' : 'Delete Folder'}
          message={deleting.kind === 'file'
            ? `Move "${middleEllipsis(deleting.doc.title, 48)}" to ${trashName}?\n\n${trashRestore('it')}`
            : `Move the folder "${middleEllipsis(deleting.folder, 48)}" and everything in it${deleting.count ? ` (${deleting.count.capped ? 'at least ' : ''}${plural(deleting.count.inside, 'file')})` : ''} to ${trashName}?\n\n${trashRestore('it')}`}
          confirmText="Move to Trash"
          dangerous={true}
        />
      )}
    </div>
  );
}
