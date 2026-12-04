import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { FileX, Loader2, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import ToolbarButton from './ToolbarButton';
import NoticeBanner, { NoticeBannerAction } from '../../common/NoticeBanner';
import PathText from '../../common/PathText';
import { EmptyState, Select } from '../../ui';
import { diskVersionOf, fsPathOf, nameOf, onFsChanged } from '../../../storage/fsLibrary';
import {
  audioState, audioVersionOf, formatAudioTime, reloadAudio, seekAudio, setAudioRate, setAudioVolume, subscribeAudio, toggleAudio, toggleAudioMuted,
} from '../../../utils/audioTabs';

/**
 * The audio player: what a pane of the Documents page shows for an audio file of the Files section (mp3, m4a,
 * aac, wav, ogg, oga, opus, flac, weba, webm). As a browser shows an audio file opened on its own: an empty
 * content area with ONE player bar in its middle - play / pause, the seek bar, the time, mute and the volume,
 * the speed - and the file's name above it. Nothing else.
 *
 * A themed bar, not the native <audio controls>: the native control cannot take the app's tokens (its colours
 * are the browser's, in every theme and in high contrast) and its buttons are not the app's; this one is built
 * from the toolbar's shared button and plain range inputs coloured by the theme (accent-color), so it reads the
 * same in every theme. The layout is the native control's.
 *
 * The sound itself is not in this component: the tab's <audio> element lives in src/utils/audioTabs.js, so it
 * keeps playing when another tab is shown and stops when its tab closes. This is its controls.
 *
 * Keys, with the focus in the player: Space (or K) play / pause, Left / Right seek 5 seconds (Shift: 30),
 * Home / End the start / the end, M mute, Up / Down the volume.
 */
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export default function AudioPlayer({ documentId, onInfo, fileConflict = null, onResolveFileConflict }) {
  const path = fsPathOf(documentId) || '';
  const subscribe = useCallback((fn) => subscribeAudio(documentId, fn), [documentId]);
  const getState = useCallback(() => audioState(documentId), [documentId]);
  const state = useSyncExternalStore(subscribe, getState, getState);
  const ready = state.status === 'ready';

  // another app changed the file: it is read again, at the same position
  useEffect(() => onFsChanged(async () => {
    const known = audioVersionOf(documentId);
    if (!known) return;
    const disk = await diskVersionOf(documentId);
    if (disk !== null && disk !== known) reloadAudio(documentId);
  }), [documentId]);

  // what the status bar says: elapsed / total (to the second: not a new object on every tick of the clock)
  const elapsed = Math.floor(state.time);
  const total = Math.floor(state.duration);
  const info = useMemo(() => (state.status === 'ready' ? { kind: 'audio', time: elapsed, duration: total, playing: state.playing, muted: state.muted, size: state.size, format: state.format } : null), [state.status, elapsed, total, state.playing, state.muted, state.size, state.format]);
  useEffect(() => { onInfo?.(info); }, [info, onInfo]);
  useEffect(() => () => { onInfo?.(null); }, [onInfo]);

  const onKeyDown = (e) => {
    if (!ready || e.metaKey || e.ctrlKey || e.altKey) return;
    // (a range input and the speed list keep their own arrows; a button keeps its own Space / Enter)
    const tag = e.target.tagName;
    const inField = tag === 'SELECT' || (tag === 'INPUT' && e.target.type === 'range');
    const key = e.key;
    if ((key === ' ' || key === 'k' || key === 'K') && tag !== 'BUTTON' && tag !== 'SELECT') { e.preventDefault(); toggleAudio(documentId); return; }
    if (key === 'm' || key === 'M') { e.preventDefault(); toggleAudioMuted(documentId); return; }
    if (inField) return;
    const step = e.shiftKey ? 30 : 5;
    if (key === 'ArrowRight') { e.preventDefault(); seekAudio(documentId, state.time + step); } else if (key === 'ArrowLeft') { e.preventDefault(); seekAudio(documentId, state.time - step); } else if (key === 'Home') { e.preventDefault(); seekAudio(documentId, 0); } else if (key === 'End') { e.preventDefault(); seekAudio(documentId, state.duration); } else if (key === 'ArrowUp') { e.preventDefault(); setAudioVolume(documentId, state.volume + 0.1); } else if (key === 'ArrowDown') { e.preventDefault(); setAudioVolume(documentId, state.volume - 0.1); }
  };

  return (
    <div className="flex flex-col h-full bg-os-card" data-testid="audio-player" data-audio-playing={state.playing ? 'true' : 'false'} data-audio-muted={state.muted ? 'true' : 'false'}>
      {fileConflict && (
        <NoticeBanner tone="warning" testId="document-file-conflict" role="alert" title={fileConflict.trashed ? 'Moved to the trash:' : 'Deleted outside Jacarium:'}>
          <span>this audio file is no longer in the folder. The tab is kept until you close it.</span>
          <NoticeBannerAction onClick={() => onResolveFileConflict && onResolveFileConflict('theirs')} testId="file-conflict-reload-theirs">Close the tab</NoticeBannerAction>
        </NoticeBanner>
      )}
      <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-6 bg-os-card-secondary">
        {state.status === 'error' ? (
          <EmptyState icon={FileX} title="This audio file cannot be played" description={state.error} testId="audio-error" />
        ) : !ready ? (
          <div className="text-os-text-muted" data-testid="audio-loading" role="status" aria-label="Loading the audio"><Loader2 size={20} className="animate-spin" aria-hidden="true" /></div>
        ) : (
          <div className="w-full max-w-xl flex flex-col items-center gap-3">
            <div className="max-w-full text-sm font-medium text-os-text-primary" data-testid="audio-name">
              <PathText path={nameOf(path)} max={56} mono={false} />
            </div>
            {/* the player bar: one row, as the browser's own audio control */}
            <div
              role="group"
              aria-label={`Audio player: ${nameOf(path)}`}
              tabIndex={0}
              onKeyDown={onKeyDown}
              data-testid="audio-bar"
              className="sc-audio-bar w-full flex items-center gap-2 px-3 py-2 rounded-full border border-os-border bg-os-card shadow-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-os-blue/40"
            >
              <ToolbarButton Icon={state.playing ? Pause : Play} title={state.playing ? 'Pause (Space)' : 'Play (Space)'} onClick={() => toggleAudio(documentId)} testId="audio-play" />
              <span className="text-xs tabular-nums whitespace-nowrap text-os-text-secondary" data-testid="audio-time">
                {formatAudioTime(state.time)} / {formatAudioTime(state.duration)}
              </span>
              <input
                type="range" min={0} max={Math.max(state.duration, 0.01)} step="any" value={Math.min(state.time, state.duration || 0)}
                onChange={(e) => seekAudio(documentId, Number(e.target.value))}
                aria-label="Seek" aria-valuetext={`${formatAudioTime(state.time)} of ${formatAudioTime(state.duration)}`}
                data-testid="audio-seek"
                className="sc-audio-range flex-1 min-w-0"
              />
              <ToolbarButton Icon={state.muted || state.volume === 0 ? VolumeX : Volume2} title={state.muted ? 'Unmute (M)' : 'Mute (M)'} onClick={() => toggleAudioMuted(documentId)} pressed={state.muted} testId="audio-mute" />
              <input
                type="range" min={0} max={1} step={0.05} value={state.muted ? 0 : state.volume}
                onChange={(e) => setAudioVolume(documentId, Number(e.target.value))}
                aria-label="Volume" aria-valuetext={`${Math.round((state.muted ? 0 : state.volume) * 100)}%`}
                data-testid="audio-volume"
                className="sc-audio-range w-20 shrink-0"
              />
              <Select value={String(state.rate)} onChange={(e) => setAudioRate(documentId, Number(e.target.value))} aria-label="Playback speed" data-testid="audio-rate" className="!w-auto shrink-0 text-xs">
                {RATES.map((rate) => <option key={rate} value={String(rate)}>{rate}×</option>)}
              </Select>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
