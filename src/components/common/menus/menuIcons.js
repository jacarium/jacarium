import {
  Pause,
  Play,
  Volume2,
  VolumeX,
  ListChecks,
  ArrowDownAZ,
  Binary,
  BookPlus,
  Bot,
  CalendarMinus,
  CalendarPlus,
  Check,
  Clipboard,
  Clock,
  Columns2,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  Scissors,
  ClipboardPaste,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileJson,
  FilePlus,
  FileSearch,
  FileSpreadsheet,
  FileText,
  Sheet,
  Filter,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  FolderX,
  PanelsTopLeft,
  Image,
  ImagePlus,
  Replace,
  Lock,
  Pencil,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  Settings,
  Square,
  SpellCheck,
  Tags,
  Trash2,
  Unlock,
  Upload,
  UserCog,
  Variable,
  X
} from 'lucide-react';

/**
 * The one place that decides which icon stands for which menu action, so
 * "Duplicate" looks the same in the Documents sidebar, the Kanban board list
 * and the workflow context menu. Every context menu and action dropdown in
 * the app draws from this map (through MenuItemIcon, or by passing one of
 * these to ContextMenuItem / HamburgerMenuItem / CategorySubmenu).
 *
 * Conventions:
 *   - "New X" is Plus, except a new document (FilePlus), a new sheet (the
 *     sheet's own grid icon, as in the trees and the tabs), a new category
 *     (FolderPlus) and a new calendar entry (CalendarPlus).
 *   - Exports are named by format: JSON (FileJson), Base64 (Binary),
 *     ZIP (FileArchive), PDF (FileText); an export whose label names no
 *     format is a plain Download, and every import is an Upload.
 *   - The cloud trio is the same on Documents, Kanban, Tasks and Workflows:
 *     Share with the Team (CloudUpload), Sync Changes (RefreshCw), Stop
 *     Sharing (CloudOff); the keys keep their cloud names.
 *   - All "Close ... tab(s)" entries use X, as the tab menus always did.
 */
export const MENU_ICONS = {
  muteTab: VolumeX,
  unmuteTab: Volume2,
  pauseAudio: Pause,
  playAudio: Play,
  new: Plus,
  newDocument: FilePlus,
  newSheet: Sheet,
  newCategory: FolderPlus,
  newCalendarEntry: CalendarPlus,
  edit: Pencil,
  rename: Pencil,
  duplicate: Copy,
  delete: Trash2,
  export: Download,
  exportJson: FileJson,
  exportBase64: Binary,
  exportZip: FileArchive,
  exportPdf: FileText,
  exportXlsx: FileSpreadsheet,
  import: Upload,
  download: Download,
  moveToCategory: FolderInput,
  managePermissions: UserCog,
  uploadToCloud: CloudUpload,
  syncToCloud: RefreshCw,
  removeFromCloud: CloudOff,
  closeTab: X,
  openInNewWindow: ExternalLink,
  openLeft: PanelLeft,
  openRight: PanelRight,
  copyText: Clipboard,
  // the editor's clipboard items (the shared context menu's Cut / Copy / Paste)
  cut: Scissors,
  copy: Copy,
  paste: ClipboardPaste,
  sortByDate: Clock,
  sortByTitle: ArrowDownAZ,
  sortByCloud: Cloud,
  preview: Eye,
  // a document's preview in the other pane of the split view
  previewSide: Columns2,
  lock: Lock,
  unlock: Unlock,
  aiContext: Bot,
  // the editor's spelling items (a suggestion, Add to dictionary)
  spelling: SpellCheck,
  addWord: BookPlus,
  findInFiles: FileSearch,
  searchIn: Search,
  applyFilter: Filter,
  editTags: Tags,
  insert: ImagePlus,
  replaceImage: Replace,
  removeFromList: CalendarMinus,
  hideSidebar: PanelLeftClose,
  showSidebar: PanelLeftOpen,
  variables: Variable,
  mediaLibrary: Image,
  settings: Settings,
  // the Documents sidebar: which sections it shows (the View submenu), and the Files section's folder actions
  view: PanelsTopLeft,
  newFolder: FolderPlus,
  moveToFolder: FolderInput,
  revealInFolder: FolderOpen,
  chooseFolder: FolderSearch,
  closeFolder: FolderX,
  selectMultiple: ListChecks,
  // the Run panel: run a file of the Files section with its interpreter, stop it
  run: Play,
  stop: Square,
  // the runner's indicator in the Run panel (a server): the user's session in it
  sessionStart: Power,
  sessionTerminate: PowerOff,
  sessionRestart: RefreshCw,
  // a checked row of a menu (ContextMenuItem `checked`)
  checked: Check
};
