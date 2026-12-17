import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, Keyboard, Loader2, Maximize2, Minimize2, Moon, RefreshCw, Server, SlidersHorizontal, Subtitles, Sun, Tv, X } from 'lucide-react';
import { toast } from 'sonner';
import jassubWorkerUrl from 'jassub/dist/worker/worker.js?url';
import jassubWasmUrl from 'jassub/dist/wasm/jassub-worker.wasm?url';
import jassubModernWasmUrl from 'jassub/dist/wasm/jassub-worker-modern.wasm?url';
import jassubWasmWorkerUrl from 'jassub/dist/wasm/jassub-worker.js?url';
import jassubModernWasmWorkerUrl from 'jassub/dist/wasm/jassub-worker-modern.js?url';
import jassubFontUrl from 'jassub/dist/default.woff2?url';
import {
  api,
  buildStreamProxyUrl,
  mirrorLabel,
  pickDownloadableStream,
  playToySfx,
  startVideoDownload,
  useDownloads
} from '../api';
import { DownloadWidget, openDownloadPanel } from './DownloadWidget';
import type { MediaDetail, SubtitleTrack, VideoStream } from '../types';

const MIRROR_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(msg)), ms);
    promise.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      }
    );
  });
}

function streamHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

interface VideoPlayerProps {
  detail: MediaDetail;
  episodeIndex: number;
  switchingMirror?: string | null;
  onSwitchMirror?: (sourceKey: string, silent?: boolean) => Promise<boolean> | void;
  onChangeEpisode: (idx: number) => void;
  onClose: () => void;
}

export function VideoPlayer({
  detail,
  episodeIndex,
  switchingMirror = null,
  onSwitchMirror,
  onChangeEpisode,
  onClose
}: VideoPlayerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const shakaRef = useRef<{ destroy: () => Promise<void> } | null>(null);
  const jassubRef = useRef<{ destroy: () => Promise<void> } | null>(null);

  const [streams, setStreams] = useState<VideoStream[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [subIdx, setSubIdx] = useState(0); // -1 = Off
  const [loading, setLoading] = useState(true);
  const [loadingMsg, setLoadingMsg] = useState('Loading video...');
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [cinemaLights, setCinemaLights] = useState(false);
  const [tvTaps, setTvTaps] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pseudoFs, setPseudoFs] = useState(false);
  const episode = detail.episodes[episodeIndex];
  const activeStream = streams[selectedIdx] || null;
  const activeSub: SubtitleTrack | null =
    activeStream && subIdx >= 0 ? activeStream.subtitles[subIdx] || null : null;
  const mountedRef = useRef(true);
  const failedMirrorsRef = useRef<Set<string>>(new Set());
  const autoSwitchingRef = useRef(false);
  const streamReadyRef = useRef(false);
  const streamTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abandonedStreamRef = useRef<VideoStream | null>(null);
  const epNumberRef = useRef<number | string | undefined>(undefined);
  if (epNumberRef.current !== episode?.number) {
    epNumberRef.current = episode?.number;
    failedMirrorsRef.current.clear();
    autoSwitchingRef.current = false;
  }
  const latestRef = useRef({ streams, selectedIdx, detail, onSwitchMirror });
  latestRef.current = { streams, selectedIdx, detail, onSwitchMirror };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (streamTimeoutRef.current) clearTimeout(streamTimeoutRef.current);
    };
  }, []);

  function clearStreamTimer() {
    if (streamTimeoutRef.current) {
      clearTimeout(streamTimeoutRef.current);
      streamTimeoutRef.current = null;
    }
  }

  function markStreamReady() {
    streamReadyRef.current = true;
    clearStreamTimer();
  }
  const downloads = useDownloads();
  const dlStream = pickDownloadableStream(streams, selectedIdx);
  const cleanSeriesTitle = detail.title.replace(/\s*\[Uncensored\]$/i, '').trim();
  const activeDl = episode
    ? downloads.find(
        (d) => d.title === `${cleanSeriesTitle} · Ep ${episode.number}` && (d.status === 'downloading' || d.status === 'saving' || d.status === 'done')
      )
    : undefined;

  async function handleDownloadClick() {
    if (!dlStream) {
      toast('Switch to a non-DASH mirror to download this episode offline!');
      return;
    }
    if (activeDl) {
      openDownloadPanel();
      if (activeDl.status === 'downloading' || activeDl.status === 'saving') {
        return;
      }
      if (activeDl.status === 'done') {
        return;
      }
    }
    playToySfx('coin');
    toast(`Saving Ep ${episode.number} (${dlStream.quality}) to Downloads...`);
    try {
      const saved = await startVideoDownload(detail.title, episode.number, dlStream);
      playToySfx('fanfare');
      toast(`Saved to ${saved.path || `Downloads/${saved.fileName}`}`);
    } catch (e) {
      const msg = String(e);
      if (!msg.includes('Cancel') && !msg.includes('Abort')) {
        toast(`Download failed: ${msg}`);
      }
    }
  }

  const syncLandscape = (on: boolean) => {
    try {
      (window as unknown as { LustWaveNative?: { setLandscape?: (v: boolean) => void } })
        .LustWaveNative?.setLandscape?.(on);
    } catch {}
    try {
      const ori = screen.orientation as unknown as { lock?: (m: string) => Promise<void>; unlock?: () => void };
      if (on) ori?.lock?.('landscape').catch(() => {});
      else ori?.unlock?.();
    } catch {}
  };

  async function toggleFullscreen() {
    playToySfx('pop');
    const fsActive = Boolean(document.fullscreenElement) || pseudoFs;
    if (fsActive) {
      setPseudoFs(false);
      setIsFullscreen(false);
      syncLandscape(false);
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      return;
    }

    syncLandscape(true);
    setIsFullscreen(true);
    const target = stageRef.current || videoRef.current;
    try {
      if (target?.requestFullscreen) {
        await target.requestFullscreen();
        return;
      }
      const v = videoRef.current as unknown as { webkitRequestFullscreen?: () => Promise<void>; webkitEnterFullscreen?: () => void } | null;
      if (v?.webkitRequestFullscreen) {
        await v.webkitRequestFullscreen();
        return;
      }
      if (v?.webkitEnterFullscreen) {
        v.webkitEnterFullscreen();
        return;
      }
    } catch {
      // Fallback cleanly to edge-to-edge theater landscape container
    }
    setPseudoFs(true);
  }

  useEffect(() => {
    const dlg = dialogRef.current;
    if (dlg && !dlg.open) dlg.showModal();

    function onFsChange() {
      const nativeFs = Boolean(
        document.fullscreenElement ||
        (document as unknown as { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
      );
      if (nativeFs) {
        setIsFullscreen(true);
        syncLandscape(true);
      } else if (!pseudoFs) {
        setIsFullscreen(false);
        syncLandscape(false);
      }
    }

    function onKey(e: KeyboardEvent) {
      const video = videoRef.current;
      if (!video) return;
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        video.muted = !video.muted;
      } else if (e.key === 'k' || (e.key === ' ' && (e.target as HTMLElement)?.tagName !== 'BUTTON')) {
        e.preventDefault();
        if (video.paused) video.play().catch(() => {});
        else video.pause();
      } else if (e.key === 'ArrowRight') {
        video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        video.currentTime = Math.max(0, video.currentTime - 10);
      } else if (e.key === ']' && episodeIndex < detail.episodes.length - 1) {
        onChangeEpisode(episodeIndex + 1);
      } else if (e.key === '[' && episodeIndex > 0) {
        onChangeEpisode(episodeIndex - 1);
      }
    }
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKey);
      syncLandscape(false);
      shakaRef.current?.destroy().catch(() => {});
      jassubRef.current?.destroy().catch(() => {});
    };
  }, [episodeIndex, detail.episodes.length, pseudoFs]);

  async function tryNextMirror(reason: string): Promise<boolean> {
    const { detail: curDetail, onSwitchMirror: switchFn } = latestRef.current;
    if (autoSwitchingRef.current) return true;
    if (curDetail.activeSource) failedMirrorsRef.current.add(curDetail.activeSource);
    if (!switchFn) return false;

    const candidates = curDetail.availableSources.filter(
      (s) => s.source !== curDetail.activeSource && !failedMirrorsRef.current.has(s.source)
    );
    if (!candidates.length) return false;

    autoSwitchingRef.current = true;
    const fromLabel = mirrorLabel(curDetail.activeSource);
    try {
      for (const nextSrc of candidates) {
        if (!mountedRef.current) return false;
        failedMirrorsRef.current.add(nextSrc.source);
        setLoading(true);
        setError(null);
        setLoadingMsg(`${fromLabel} ${reason} — trying ${nextSrc.name}...`);
        toast(`${fromLabel} ${reason} — switching to ${nextSrc.name}`);
        const ok = await switchFn(nextSrc.source, true);
        if (ok !== false) return true;
      }
      return false;
    } finally {
      autoSwitchingRef.current = false;
    }
  }

  function fallbackToNextStream(reason: string, timedOut = false) {
    clearStreamTimer();
    const { streams: curStreams, selectedIdx: curIdx, detail: curDetail } = latestRef.current;
    const cur = curStreams[curIdx];
    let nextIdx = -1;

    if (curIdx + 1 < curStreams.length) {
      if (!timedOut) {
        nextIdx = curIdx + 1;
      } else {
        const curHost = cur ? streamHost(cur.url) : '';
        const diffIdx = curStreams.findIndex(
          (s, i) => i > curIdx && (s.source !== cur?.source || (curHost && streamHost(s.url) !== curHost))
        );
        if (diffIdx !== -1) nextIdx = diffIdx;
      }
    }

    if (nextIdx !== -1) {
      setError(null);
      setSelectedIdx(nextIdx);
      return;
    }

    const hasOtherMirrors = curDetail.availableSources.some(
      (s) => s.source !== curDetail.activeSource && !failedMirrorsRef.current.has(s.source)
    );
    if (hasOtherMirrors && onSwitchMirror) {
      void tryNextMirror(reason).then((switched) => {
        if (mountedRef.current && !switched) {
          setLoading(false);
          setError(`All mirrors failed (${reason})`);
        }
      });
    } else {
      setError(reason.startsWith('Video') ? reason : `Video ${reason}`);
    }
  }

  useEffect(() => {
    let alive = true;
    clearStreamTimer();
    abandonedStreamRef.current = null;
    setLoading(true);
    setLoadingMsg(`Loading from ${mirrorLabel(detail.activeSource)}...`);
    setError(null);
    setStreams([]);
    setSelectedIdx(0);
    setSubIdx(0);

    withTimeout(
      api.getVideoSources(episode, detail.activeSource || undefined, true),
      MIRROR_TIMEOUT_MS,
      'timed out after 20s'
    )
      .then((res) => {
        if (!alive) return;
        if (!res.streams?.length) throw new Error('returned no playable streams');
        setStreams(res.streams);
        const preferredSub = res.streams[0]?.subtitles.findIndex((s) => s.default);
        setSubIdx(preferredSub != null && preferredSub >= 0 ? preferredSub : (res.streams[0]?.subtitles.length ? 0 : -1));
        setLoading(false);
      })
      .catch(async (e) => {
        if (!alive) return;
        const msg = e instanceof Error ? e.message : String(e);
        const shortReason = msg.toLowerCase().includes('timed out') ? 'timed out' : 'failed';
        const switched = await tryNextMirror(shortReason);
        if (!alive) return;
        if (!switched) {
          setError(msg || 'No playable streams found');
          setLoading(false);
        }
      });

    return () => { alive = false; };
  }, [episode.id, detail.activeSource, retryNonce]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeStream) return;
    let cancelled = false;
    streamReadyRef.current = false;
    abandonedStreamRef.current = null;
    clearStreamTimer();

    streamTimeoutRef.current = setTimeout(() => {
      if (cancelled || streamReadyRef.current) return;
      abandonedStreamRef.current = activeStream;
      shakaRef.current?.destroy().catch(() => {});
      shakaRef.current = null;
      try {
        video.pause();
        video.removeAttribute('src');
      } catch {}
      fallbackToNextStream('timed out after 20s', true);
    }, MIRROR_TIMEOUT_MS);

    async function setupStream() {
      if (shakaRef.current) {
        await shakaRef.current.destroy().catch(() => {});
        shakaRef.current = null;
      }
      if (!video || !activeStream || cancelled) return;

      const isManifest =
        activeStream.container === 'hls' ||
        /\.m3u8(?:\?|$)/i.test(activeStream.url) ||
        /\.mpd(?:\?|$)/i.test(activeStream.url);

      if (!isManifest) {
        video.removeAttribute('src');
        video.src = activeStream.playbackUrl;
        video.load();
        video.play().catch(() => {});
        return;
      }

      const { default: shaka } = await import('shaka-player');
      if (cancelled || !video) return;

      shaka.polyfill.installAll();
      if (!shaka.Player.isBrowserSupported()) {
        video.src = activeStream.playbackUrl;
        video.play().catch(() => {});
        return;
      }

      const player = new shaka.Player();
      await player.attach(video);
      shakaRef.current = player;

      player.addEventListener('error', (ev: Event) => {
        if (cancelled) return;
        const dErr = (ev as CustomEvent<{ severity?: number }>).detail;
        if (!dErr || dErr.severity === 2) {
          fallbackToNextStream('failed to play');
        }
      });

      const net = player.getNetworkingEngine();
      if (net && activeStream.needsProxy) {
        net.registerRequestFilter((_type, request) => {
          const uri = request.uris[0];
          if (uri && !uri.includes('/proxy?src=')) {
            request.uris[0] = buildStreamProxyUrl(activeStream.source, uri);
          }
        });
      }

      // Load original manifest URL so Shaka resolves relative .mpd/.m3u8 segments against the real origin
      // before requestFilter rewrites each request through /api/proxy
      const loadTarget = activeStream.needsProxy ? activeStream.url : activeStream.playbackUrl;
      try {
        await player.load(loadTarget);
        if (!cancelled) video.play().catch(() => {});
      } catch (e) {
        if (!cancelled) fallbackToNextStream(`failed to play (${e})`);
      }
    }

    setupStream();

    return () => {
      cancelled = true;
      clearStreamTimer();
      shakaRef.current?.destroy().catch(() => {});
      shakaRef.current = null;
    };
  }, [activeStream]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let disposed = false;

    async function setupAss() {
      if (jassubRef.current) {
        await jassubRef.current.destroy().catch(() => {});
        jassubRef.current = null;
      }
      if (disposed || !video || !activeSub || activeSub.format !== 'ass') return;

      try {
        const { default: JASSUB } = await import('jassub');
        if (disposed) return;
        const instance = new JASSUB({
          video,
          subUrl: activeSub.playbackUrl,
          workerUrl: jassubWorkerUrl,
          wasmUrl: jassubWasmUrl,
          modernWasmUrl: jassubModernWasmUrl,
          wasmWorkerUrl: jassubWasmWorkerUrl,
          modernWasmWorkerUrl: jassubModernWasmWorkerUrl,
          fonts: [jassubFontUrl]
        });
        if (!disposed) jassubRef.current = instance;
        else instance.destroy().catch(() => {});
      } catch (e) {
        console.warn('Subtitle renderer failed:', e);
      }
    }

    setupAss();

    return () => {
      disposed = true;
      jassubRef.current?.destroy().catch(() => {});
      jassubRef.current = null;
    };
  }, [activeSub]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="player-title"
      onCancel={(e) => {
        e.preventDefault();
        setPseudoFs(false);
        setIsFullscreen(false);
        syncLandscape(false);
        onClose();
      }}
      onClose={() => {
        setPseudoFs(false);
        setIsFullscreen(false);
        syncLandscape(false);
        onClose();
      }}
      className="fixed inset-0 m-0 flex h-[100dvh] max-h-none w-screen max-w-none items-center justify-center overflow-visible border-0 bg-transparent p-0 outline-none"
    >
      <div
        className={`retro-panel flex flex-col overflow-hidden transition-colors duration-200 ${
          pseudoFs
            ? 'h-[100dvh] max-h-none w-screen max-w-none rounded-none border-0 bg-black text-[#fff9ee]'
            : `max-h-[92dvh] w-[min(96vw,70rem)] rounded-3xl ${cinemaLights ? 'bg-[#1a1324] text-[#fff9ee]' : 'bg-[#fff9ee] text-[#2b2038]'}`
        }`}
      >
      <div
        className={`flex shrink-0 items-center justify-between gap-4 border-b-2 border-[#2b2038] px-4 py-2.5 sm:px-5 ${
          cinemaLights ? 'bg-[#2b2038] text-[#fff9ee]' : 'bg-[#ffd166] text-[#2b2038]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            title="Tap the retro TV!"
            onClick={() => {
              const next = tvTaps + 1;
              setTvTaps(next);
              playToySfx('coin');
              toast(
                next >= 3
                  ? 'CRT tubes warmed to 110%! Cartoon rays activated.'
                  : 'Smacked the CRT gently to boost signal lol',
                { icon: <Tv className="h-4 w-4 text-[#ff5a79]" /> }
              );
            }}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border-2 border-[#2b2038] bg-[#ff5a79] text-white transition hover:rotate-[-6deg]"
          >
            <Tv className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h1 id="player-title" className="font-display truncate text-sm font-bold sm:text-base">
              {detail.title.replace(/\s*\[Uncensored\]$/i, '')}
            </h1>
            <p className="text-xs font-bold opacity-75">
              {episode.title}
              {activeStream && ` · ${activeStream.quality}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!loading && streams.length > 0 && (
            <button
              type="button"
              onClick={() => void handleDownloadClick()}
              title="Download episode to Downloads folder"
              aria-label="Download episode"
              className={`retro-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold ${
                activeDl?.status === 'downloading' || activeDl?.status === 'saving'
                  ? 'bg-[#4cc9f0] text-[#2b2038]'
                  : activeDl?.status === 'done'
                    ? 'bg-[#2ec4b6] text-white'
                    : 'bg-[#2ec4b6] text-white'
              }`}
            >
              {activeDl?.status === 'downloading' || activeDl?.status === 'saving' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{activeDl.status === 'saving' ? 'Saving' : `${Math.round(activeDl.percent)}%`}</span>
                </>
              ) : activeDl?.status === 'done' ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Saved</span>
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Download</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              playToySfx('pop');
              setCinemaLights((v) => !v);
            }}
            title={cinemaLights ? 'Turn lights on' : 'Dim bezel lights'}
            aria-label={cinemaLights ? 'Turn lights on' : 'Dim bezel lights'}
            className="retro-btn cursor-pointer rounded-xl bg-white p-1.5 text-[#2b2038] hover:bg-[#4cc9f0]"
          >
            {cinemaLights ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            disabled={episodeIndex <= 0}
            onClick={() => {
              playToySfx('pop');
              onChangeEpisode(episodeIndex - 1);
            }}
            aria-label="Previous episode"
            className="retro-btn cursor-pointer rounded-xl bg-white p-1.5 text-[#2b2038] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={episodeIndex >= detail.episodes.length - 1}
            onClick={() => {
              playToySfx('pop');
              onChangeEpisode(episodeIndex + 1);
            }}
            aria-label="Next episode"
            className="retro-btn cursor-pointer rounded-xl bg-white p-1.5 text-[#2b2038] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              void toggleFullscreen();
            }}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen landscape (F)'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen landscape'}
            className={`retro-btn cursor-pointer rounded-xl p-1.5 text-[#2b2038] hover:bg-[#4cc9f0] ${
              isFullscreen ? 'bg-[#ffd166]' : 'bg-white'
            }`}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => {
              playToySfx('pop');
              setPseudoFs(false);
              setIsFullscreen(false);
              syncLandscape(false);
              onClose();
            }}
            aria-label="Close player"
            className="retro-btn cursor-pointer rounded-xl bg-[#ff5a79] p-1.5 text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        className={`flex min-h-0 flex-1 overflow-hidden ${
          pseudoFs || isFullscreen ? 'flex-col' : 'flex-col md:flex-row'
        }`}
      >
        <div
          ref={stageRef}
          className={`flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black ${
            pseudoFs || isFullscreen ? 'h-full w-full' : ''
          }`}
        >
          {loading ? (
            <div
              className={`flex w-full flex-col items-center justify-center gap-3 bg-black text-[#ffd166] ${
                pseudoFs || isFullscreen
                  ? 'h-full'
                  : 'aspect-video max-h-[46dvh] md:max-h-[calc(92dvh-58px)]'
              }`}
            >
              <Loader2 className="h-8 w-8 animate-spin" />
              <span className="font-display px-4 text-center text-sm font-bold">{loadingMsg}</span>
            </div>
          ) : error ? (
            <div
              className={`flex w-full flex-col items-center justify-center gap-3 bg-black p-6 text-center ${
                pseudoFs || isFullscreen
                  ? 'h-full'
                  : 'aspect-video max-h-[46dvh] md:max-h-[calc(92dvh-58px)]'
              }`}
            >
              <p className="font-display text-sm font-bold text-[#ff5a79]">{error}</p>
              <button
                type="button"
                onClick={() => {
                  failedMirrorsRef.current.clear();
                  setError(null);
                  setSelectedIdx(0);
                  setRetryNonce((n) => n + 1);
                }}
                className="retro-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#ffd166] px-4 py-1.5 text-xs font-bold text-[#2b2038]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <video
              ref={videoRef}
              controls
              controlsList="nodownload"
              playsInline
              onLoadedData={markStreamReady}
              onCanPlay={markStreamReady}
              onPlaying={markStreamReady}
              onEnded={() => {
                if (episodeIndex + 1 < detail.episodes.length) {
                  playToySfx('coin');
                  onChangeEpisode(episodeIndex + 1);
                }
              }}
              onError={() => {
                if (abandonedStreamRef.current === activeStream) return;
                fallbackToNextStream('failed to load on this mirror');
              }}
              className={`block bg-black ${
                pseudoFs || isFullscreen
                  ? 'h-full max-h-none w-full object-contain'
                  : 'max-h-[48dvh] w-full object-contain md:max-h-[calc(92dvh-58px)]'
              }`}
            >
              {activeSub && activeSub.format !== 'ass' && (
                <track
                  key={activeSub.playbackUrl}
                  kind="subtitles"
                  src={activeSub.playbackUrl}
                  srcLang={activeSub.lang}
                  label={activeSub.label}
                  default
                />
              )}
            </video>
          )}
        </div>

        {!pseudoFs &&
          !isFullscreen &&
          ((!loading && streams.length > 0) || (onSwitchMirror && detail.availableSources.length > 1)) && (
          <div className="flex max-h-[38dvh] shrink-0 flex-col gap-3 overflow-y-auto overscroll-contain border-t-2 border-[#2b2038] bg-[#fff9ee] p-3.5 text-[#2b2038] md:max-h-[calc(92dvh-58px)] md:w-64 md:border-t-0 md:border-l-2 lg:w-72">
            {onSwitchMirror && detail.availableSources.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-extrabold text-[#2b2038]/75">
                  <Server className="h-3.5 w-3.5 text-[#2ec4b6]" aria-hidden="true" />
                  Mirror:
                </span>
                {detail.availableSources.map((src) => {
                  const active = src.source === detail.activeSource;
                  const busy = switchingMirror === src.source;
                  return (
                    <button
                      key={src.source}
                      type="button"
                      disabled={Boolean(switchingMirror)}
                      onClick={() => {
                        playToySfx('coin');
                        failedMirrorsRef.current.delete(src.source);
                        void onSwitchMirror(src.source);
                      }}
                      className={`retro-btn inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-bold ${
                        active ? 'bg-[#ffd166] text-[#2b2038]' : 'bg-white text-[#2b2038]'
                      }`}
                    >
                      {busy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : active ? (
                        <Check className="h-3 w-3" />
                      ) : null}
                      <span>{src.name}</span>
                      {src.maxQuality && (
                        <span className="rounded bg-[#2b2038] px-1 text-[10px] text-white">
                          {src.maxQuality}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {!loading && streams.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-extrabold text-[#2b2038]/75">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#ff5a79]" aria-hidden="true" />
                  Quality:
                </span>
                {streams.map((s, idx) => {
                  const active = idx === selectedIdx;
                  const dupCount = streams.filter((x) => x.label === s.label).length;
                  const dupIndex = dupCount > 1 ? streams.slice(0, idx).filter((x) => x.label === s.label).length + 1 : 0;
                  return (
                    <button
                      key={`${s.source}-${s.quality}-${idx}`}
                      type="button"
                      onClick={() => {
                        playToySfx('coin');
                        setError(null);
                        setSelectedIdx(idx);
                        const def = s.subtitles.findIndex((sub) => sub.default);
                        setSubIdx(def >= 0 ? def : (s.subtitles.length ? 0 : -1));
                      }}
                      className={`retro-btn cursor-pointer rounded-xl px-3 py-1 text-xs font-bold ${
                        active ? 'bg-[#ff5a79] text-white' : 'bg-white text-[#2b2038]'
                      }`}
                    >
                      {s.label}{dupIndex > 1 ? ` · Alt ${dupIndex}` : ''}
                    </button>
                  );
                })}
              </div>
            )}

            {activeStream && activeStream.subtitles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-extrabold text-[#2b2038]/75">
                  <Subtitles className="h-3.5 w-3.5 text-[#4cc9f0]" aria-hidden="true" />
                  Subtitles:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    playToySfx('pop');
                    setSubIdx(-1);
                  }}
                  className={`retro-btn cursor-pointer rounded-xl px-2.5 py-0.5 text-xs font-bold ${
                    subIdx === -1 ? 'bg-[#ffd166] text-[#2b2038]' : 'bg-white text-[#2b2038]'
                  }`}
                >
                  Off
                </button>
                {activeStream.subtitles.map((sub, i) => (
                  <button
                    key={`${sub.url}-${i}`}
                    type="button"
                    onClick={() => {
                      playToySfx('pop');
                      setSubIdx(i);
                    }}
                    className={`retro-btn cursor-pointer rounded-xl px-2.5 py-0.5 text-xs font-bold ${
                      subIdx === i ? 'bg-[#4cc9f0] text-[#2b2038]' : 'bg-white text-[#2b2038]'
                    }`}
                  >
                    {sub.label || sub.lang}
                  </button>
                ))}
              </div>
            )}

            <p className="hidden items-center gap-1.5 text-[11px] font-bold opacity-60 sm:flex">
              <Keyboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Space/K Play · Left/Right 10s · F Full · M Mute · [ / ] Ep</span>
            </p>
          </div>
        )}
      </div>
      </div>
      <DownloadWidget />
    </dialog>
  );
}

export default VideoPlayer;
