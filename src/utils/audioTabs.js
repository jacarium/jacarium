/**
 * The audio of the audio TABS of the Files section (an .mp3, .wav, .ogg ... opened in a tab).
 *
 * A pane shows one tab at a time, but a tab's audio keeps playing when another tab is shown - so the <audio>
 * element is not the pane's: it lives HERE, one per open audio tab, and the player in the pane
 * (src/components/features/documents/AudioPlayer.jsx) is only its controls. The tab strip reads the same state
 * for its speaker icon and its "Mute tab" entry.
 *
 *   - the sound comes like an image does: the main process reads the file (the library's path checks, a size
 *     limit) and hands over its bytes with the type of its extension; they become a blob: URL on an <audio>
 *     element that is never put into the page. No file:// URL, nothing outside the folder;
 *   - ONE tab plays at a time: starting one pauses the others (two files talking over each other is never
 *     what was meant; a paused tab keeps its place);
 *   - closing the tab stops it and frees the sound (closeAudio); a file renamed or moved keeps playing
 *     (rekeyAudio); a file changed on disk is loaded again at the same position (reloadAudio).
 */
import { fsPathOf, nameOf, readFsMedia } from '../storage/fsLibrary.js';
import { onFilesForgotten } from './fileBuffers.js';

const tabs = new Map();        // id -> { audio, url, status, error, size, format, version, listeners: Set }
const anyListeners = new Set();
let version = 0;

const snapshotOf = (entry) => {
  const { audio } = entry;
  return {
    status: entry.status,                       // 'loading' | 'ready' | 'error'
    error: entry.error,
    playing: !audio.paused && !audio.ended,
    muted: audio.muted,
    volume: audio.volume,
    rate: audio.playbackRate,
    time: audio.currentTime || 0,
    duration: Number.isFinite(audio.duration) ? audio.duration : 0,
    size: entry.size,
    format: entry.format,
  };
};
function emit(entry) {
  version += 1;
  entry.snapshot = snapshotOf(entry);
  for (const fn of entry.listeners) { try { fn(); } catch { /* one listener must not stop the others */ } }
  for (const fn of anyListeners) { try { fn(); } catch { /* likewise */ } }
}

async function loadInto(entry, id, { keepTime = false } = {}) {
  const at = keepTime ? entry.audio.currentTime : 0;
  const wasPlaying = keepTime && !entry.audio.paused;
  try {
    const file = await readFsMedia(id);
    if (tabs.get(entry.id) !== entry) return;   // (closed meanwhile)
    const url = URL.createObjectURL(new Blob([file.bytes], { type: file.type }));
    const old = entry.url;
    entry.url = url; entry.size = file.size; entry.format = file.format; entry.version = file.version; entry.error = null;
    entry.audio.src = url;
    if (at > 0) { const seek = () => { try { entry.audio.currentTime = Math.min(at, entry.audio.duration || at); } catch { /* not seekable */ } }; entry.audio.addEventListener('loadedmetadata', seek, { once: true }); }
    if (wasPlaying) entry.audio.play().catch(() => {});
    if (old) URL.revokeObjectURL(old);
    entry.status = 'ready';
  } catch (error) {
    if (tabs.get(entry.id) !== entry) return;
    entry.status = 'error';
    entry.error = error?.message || 'The audio file could not be read.';
  }
  emit(entry);
}

/** The audio of a tab, created (and its file read) the first time it is asked for. */
export function ensureAudio(id) {
  let entry = tabs.get(id);
  if (entry) return entry;
  const audio = new Audio();
  audio.preload = 'metadata';
  entry = { id, audio, url: null, status: 'loading', error: null, size: 0, format: '', version: null, listeners: new Set(), snapshot: null };
  entry.snapshot = snapshotOf(entry);
  tabs.set(id, entry);
  for (const type of ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'volumechange', 'ratechange', 'loadedmetadata', 'seeked']) audio.addEventListener(type, () => emit(entry));
  audio.addEventListener('error', () => { if (entry.status === 'ready' && entry.url) { entry.status = 'error'; entry.error = 'This file is not audio the app can play, or it is damaged.'; emit(entry); } });
  loadInto(entry, id);
  return entry;
}
export const audioVersionOf = (id) => tabs.get(id)?.version || null;
const EMPTY = Object.freeze({ status: 'none', error: null, playing: false, muted: false, volume: 1, rate: 1, time: 0, duration: 0, size: 0, format: '' });
/** What a tab's audio is doing (a stable object until it changes: for useSyncExternalStore). */
export const audioState = (id) => tabs.get(id)?.snapshot || EMPTY;
export function subscribeAudio(id, fn) {
  const entry = ensureAudio(id);
  entry.listeners.add(fn);
  return () => { entry.listeners.delete(fn); };
}
/** Any tab's audio changed (the tab strip's icons). */
export function subscribeAllAudio(fn) { anyListeners.add(fn); return () => { anyListeners.delete(fn); }; }
export const audioTabsVersion = () => version;
/** id -> 'playing' | 'muted' for the tabs that are playing now (muted: playing without sound). */
export function playingAudioTabs() {
  const out = {};
  for (const [id, entry] of tabs) if (!entry.audio.paused && !entry.audio.ended) out[id] = entry.audio.muted ? 'muted' : 'playing';
  return out;
}
export const hasAudio = (id) => tabs.has(id);

export function playAudio(id) {
  const entry = ensureAudio(id);
  // one at a time: the others pause where they are
  for (const [other, e] of tabs) if (other !== id && !e.audio.paused) e.audio.pause();
  if (entry.audio.ended) { try { entry.audio.currentTime = 0; } catch { /* not seekable */ } }
  return entry.audio.play().catch(() => {});
}
export function pauseAudio(id) { tabs.get(id)?.audio.pause(); }
export function toggleAudio(id) { const entry = ensureAudio(id); if (entry.audio.paused || entry.audio.ended) playAudio(id); else entry.audio.pause(); }
export function seekAudio(id, seconds) {
  const entry = tabs.get(id);
  if (!entry) return;
  const duration = Number.isFinite(entry.audio.duration) ? entry.audio.duration : 0;
  try { entry.audio.currentTime = Math.max(0, Math.min(duration || 0, Number(seconds) || 0)); } catch { /* not seekable yet */ }
}
export function setAudioVolume(id, volume) { const entry = tabs.get(id); if (entry) { entry.audio.volume = Math.max(0, Math.min(1, Number(volume) || 0)); if (entry.audio.volume > 0 && entry.audio.muted) entry.audio.muted = false; } }
export function setAudioMuted(id, muted) { const entry = tabs.get(id); if (entry) entry.audio.muted = !!muted; }
export function toggleAudioMuted(id) { const entry = tabs.get(id); if (entry) entry.audio.muted = !entry.audio.muted; }
export function setAudioRate(id, rate) { const entry = tabs.get(id); if (entry) entry.audio.playbackRate = Math.max(0.25, Math.min(4, Number(rate) || 1)); }
/** The file changed on disk: read again, at the same position (still playing when it was). */
export function reloadAudio(id) { const entry = tabs.get(id); if (entry) loadInto(entry, id, { keepTime: true }); }

/** The tab closed: its audio stops and is freed. */
export function closeAudio(id) {
  const entry = tabs.get(id);
  if (!entry) return;
  tabs.delete(id);
  try { entry.audio.pause(); entry.audio.removeAttribute('src'); entry.audio.load(); } catch { /* gone */ }
  if (entry.url) URL.revokeObjectURL(entry.url);
  version += 1;
  for (const fn of anyListeners) { try { fn(); } catch { /* one listener must not stop the others */ } }
}
/** Close every audio tab but these ids. */
export function keepOnlyAudio(ids) { const keep = ids instanceof Set ? ids : new Set(ids); for (const id of Array.from(tabs.keys())) if (!keep.has(id)) closeAudio(id); }
/** Files were renamed or moved ({ from, to } ids): their audio goes on under the new id. */
export function rekeyAudio(pairs) {
  for (const { from, to } of pairs || []) {
    const entry = tabs.get(from);
    if (!entry || from === to) continue;
    tabs.delete(from);
    entry.id = to;
    tabs.set(to, entry);
    emit(entry);
  }
}
/** 'Song.mp3' of an audio tab's id. */
export const audioNameOf = (id) => nameOf(fsPathOf(id) || '');
/** '1:05', '1:02:03' - a position or a length in seconds. */
export function formatAudioTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
// a tab that closes takes its sound with it (the page tells the buffer store, the store tells us)
onFilesForgotten((id, keep) => { if (id != null) closeAudio(id); else if (keep) keepOnlyAudio(keep); });

/** (tests) the <audio> element of a tab. */
export const audioElementOf = (id) => tabs.get(id)?.audio || null;
