/**
 * The icon of a file in the FILES tree, by its extension - one small set of kinds, each with an icon of the
 * icon library the app already uses (lucide):
 *
 *   markdown  .md .markdown                          the files Jacarium opens
 *   sheet     .jsheet                                a Jacarium sheet (the grid: told apart by its shape, in the row's colours)
 *   text      .txt .log .rst .csv ...                plain text
 *   code      source files, scripts, styles, markup
 *   data      .json .yaml .toml .xml .ini .env ...   configuration and data (dotfiles such as .gitignore too)
 *   image     .png .jpg .svg ...
 *   pdf       .pdf
 *   audio     .mp3 .wav .ogg .flac ...
 *   archive   .zip .tar .gz ...
 *   file      everything else
 *
 * The icon says what the file is; it takes the row's colours (the theme's tokens) like the Markdown rows' icon.
 */
import { File, FileArchive, FileAudio, FileCode, FileCog, FileImage, FileText, FileType, FileType2, Sheet } from 'lucide-react';

const KINDS = {
  markdown: ['md', 'markdown'],
  sheet: ['jsheet'],
  text: ['txt', 'text', 'log', 'rst', 'adoc', 'org', 'csv', 'tsv', 'rtf'],
  code: ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'pl', 'lua', 'r', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'sql', 'html', 'htm', 'css', 'scss', 'less', 'vue', 'svelte', 'tex', 'diff', 'patch'],
  data: ['json', 'jsonl', 'yaml', 'yml', 'toml', 'xml', 'ini', 'conf', 'cfg', 'env', 'properties', 'lock', 'plist'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'tif', 'tiff', 'avif', 'heic'],
  pdf: ['pdf'],
  audio: ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac', 'weba', 'webm'],
  archive: ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst', 'dmg', 'iso'],
};
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, extensions]) => extensions.map((ext) => [ext, kind])));

/** The app-wide kind -> icon map of the FILES tree. */
export const FILE_TYPE_ICONS = Object.freeze({
  markdown: FileText,
  sheet: Sheet,
  text: FileType,
  code: FileCode,
  data: FileCog,
  image: FileImage,
  pdf: FileType2,
  audio: FileAudio,
  archive: FileArchive,
  file: File,
});
/** What a kind is called (the icon's tooltip, and what a screen reader says). */
export const FILE_TYPE_NAMES = Object.freeze({ markdown: 'Markdown file', sheet: 'Sheet', text: 'Text file', code: 'Code file', data: 'Configuration or data file', image: 'Image', pdf: 'PDF document', audio: 'Audio file', archive: 'Archive', file: 'File' });

/** '.png' of 'photo.PNG'; '' for a name without an extension (and for a dotfile such as '.gitignore'). */
export function fileExtension(name) {
  const base = String(name || '').slice(String(name || '').lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

/** The kind of a file by its name: 'markdown' | 'text' | 'code' | 'data' | 'image' | 'pdf' | 'archive' | 'file'. */
export function fileKind(name) {
  const base = String(name || '').slice(String(name || '').lastIndexOf('/') + 1);
  const ext = fileExtension(base).slice(1);
  if (ext && KIND_OF.has(ext)) return KIND_OF.get(ext);
  // a dotfile ('.gitignore', '.env.example', '.editorconfig') is configuration; 'Makefile', 'Dockerfile' are code
  if (base.startsWith('.') && base.length > 1) return 'data';
  if (/^(makefile|dockerfile|containerfile|rakefile|gemfile|procfile)$/i.test(base)) return 'code';
  return 'file';
}

/** The icon of a Sheet everywhere it is named: the trees, the tabs, the menus. It takes its row's colours, as a document's icon does. */
export const SHEET_ICON = Sheet;
/** The lucide icon component for a file name. */
export const fileTypeIcon = (name) => FILE_TYPE_ICONS[fileKind(name)];
