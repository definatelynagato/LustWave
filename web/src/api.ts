import { useSyncExternalStore } from 'react';
import {
  extensionRuntime,
  getCachedProxyBase,
  getMirrorDisplayName,
  isTauriApp,
  readCachedHome,
  syncSourceOverride
} from './extensionRuntime';
import type { DownloadTask, Episode, HomeResponse, MediaDetail, MediaItem, SearchResponse, VideoStream } from './types';

const OVERRIDES_KEY = 'lustwave.sourceOverrides.v1';
const SFX_KEY = 'lustwave.sfx';

export function mirrorLabel(code: string | null | undefined): string {
  return getMirrorDisplayName(code);
}

export function getSavedSourceOverrides(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(OVERRIDES_KEY) || '{}');
  } catch {
    return {};
  }
}

export function saveSourceOverride(id: string, source: string) {
  const cur = getSavedSourceOverrides();
  cur[id] = source;
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(cur));
  syncSourceOverride(id, source);
}

export function clearSavedSourceOverride(id: string) {
  const cur = getSavedSourceOverrides();
  delete cur[id];
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(cur));
  syncSourceOverride(id, null);
}

export function buildStreamProxyUrl(sourceHint: string | null | undefined, rawUrl: string): string {
  const base = getCachedProxyBase() || `${typeof window !== 'undefined' ? window.location.origin : ''}/api/proxy`;
  return `${base}?src=${encodeURIComponent(sourceHint || 'm1')}&url=${encodeURIComponent(rawUrl)}`;
}

export function proxyImageFallback(url: string | null | undefined, sourceHint?: string | null): string | undefined {
  if (!url) return undefined;
  const base = getCachedProxyBase() || '/api/proxy';
  return `${base}?src=${encodeURIComponent(sourceHint || 'm1')}&url=${encodeURIComponent(url)}`;
}

export function buildCoverCandidates(
  cover: string | null | undefined,
  fallbacks?: string[] | null,
  sourceHint?: string | null,
  extraThumbs?: Array<string | null | undefined>
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (u?: string | null) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    out.push(u);
    const px = proxyImageFallback(u, sourceHint);
    if (px && !seen.has(px)) {
      seen.add(px);
      out.push(px);
    }
  };
  push(cover);
  for (const f of fallbacks || []) push(f);
  for (const t of extraThumbs || []) push(t);
  return out;
}

// Gentle retro chime using Web Audio API (no external audio assets)
let audioCtx: AudioContext | null = null;
export function isSfxEnabled(): boolean {
  return localStorage.getItem(SFX_KEY) !== '0';
}
export function setSfxEnabled(on: boolean) {
  localStorage.setItem(SFX_KEY, on ? '1' : '0');
}
export function playToySfx(kind: 'pop' | 'coin' | 'fanfare' | 'bonk' = 'pop') {
  if (!isSfxEnabled() || typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

    const now = audioCtx.currentTime;
    const notes =
      kind === 'coin'
        ? [[880, 0.055], [1174.66, 0.12]]
        : kind === 'fanfare'
          ? [[523.25, 0.06], [659.25, 0.06], [783.99, 0.06], [1046.5, 0.16]]
          : kind === 'bonk'
            ? [[220, 0.06], [160, 0.1]]
            : [[580, 0.04]];

    let t = now;
    for (const [freq, dur] of notes) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = kind === 'bonk' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.04, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur);
      t += dur * 0.85;
    }
  } catch {
    // Ignore autoplay restrictions
  }
}

let homeCache: Promise<HomeResponse> | null = null;
const detailCache = new Map<string, MediaDetail>();
const similarCache = new Map<string, MediaItem[]>();
const searchCache = new Map<string, SearchResponse>();

export function clearApiCaches() {
  homeCache = null;
  detailCache.clear();
  similarCache.clear();
  searchCache.clear();
}

export function getInstantCachedHome(): HomeResponse | null {
  return readCachedHome();
}

export const api = {
  getHome: (force = false) => {
    if (force || !homeCache) {
      homeCache = extensionRuntime.getHome().catch((e) => {
        homeCache = null;
        throw e;
      });
    }
    return homeCache;
  },

  search: async (q: string, page = 1, source?: string) => {
    const key = `${q}|${page}|${source || ''}`;
    const hit = searchCache.get(key);
    if (hit) return hit;
    const res = await extensionRuntime.search(q, page, source);
    if (searchCache.size > 30) searchCache.clear();
    searchCache.set(key, res);
    return res;
  },

  getDetail: async (target: MediaItem, preferredSource?: string, forceRefresh = false) => {
    const saved = getSavedSourceOverrides()[target.id];
    const source = preferredSource || saved || undefined;
    const key = `${target.id}:${source || target.activeSource || 'default'}`;
    if (!forceRefresh && detailCache.has(key)) return detailCache.get(key)!;
    const det = await extensionRuntime.getDetail(target, source, forceRefresh);
    detailCache.set(`${target.id}:${det.activeSource || 'default'}`, det);
    return det;
  },

  switchSource: async (target: MediaItem | MediaDetail, source: string, customUrl?: string) => {
    saveSourceOverride(target.id, source);
    const det = await extensionRuntime.switchSource(target, source, customUrl);
    detailCache.set(`${target.id}:${det.activeSource || 'default'}`, det);
    return det;
  },

  findMirrors: async (target: MediaItem | MediaDetail) => extensionRuntime.findMirrors(target),

  getSimilar: async (target: MediaDetail, limit = 14) => {
    const key = `${target.id}:${limit}`;
    const hit = similarCache.get(key);
    if (hit) return { items: hit };
    const res = await extensionRuntime.getSimilar(target, limit);
    similarCache.set(key, res.items);
    return res;
  },

  getVideoSources: async (episode: Episode, source?: string, fast = false) =>
    extensionRuntime.getVideoSources(episode, source, fast),

  browse: async (section: string, page = 2) => {
    const key = `browse:${section}:${page}`;
    const hit = searchCache.get(key) as unknown as { section: string; page: number; items: MediaItem[] } | undefined;
    if (hit) return hit;
    const res = await extensionRuntime.browse(section, page);
    searchCache.set(key, res as unknown as SearchResponse);
    return res;
  }
};

// Shared live download queue across VideoPlayer & App dock
let dlList: DownloadTask[] = [];
const dlSubs = new Set<() => void>();
const browserControllers = new Map<string, AbortController>();

function updateDl(id: string, patch: Partial<DownloadTask> & { title?: string }) {
  const idx = dlList.findIndex((d) => d.id === id);
  if (idx === -1) {
    dlList = [
      {
        id,
        title: patch.title || patch.fileName || 'Download',
        fileName: patch.fileName || 'video.mp4',
        downloadedBytes: patch.downloadedBytes || 0,
        totalBytes: patch.totalBytes || 0,
        percent: patch.percent || 0,
        status: patch.status || 'downloading',
        path: patch.path || null,
        error: patch.error || null
      },
      ...dlList.slice(0, 9)
    ];
  } else {
    dlList = dlList.map((d) => (d.id === id ? { ...d, ...patch } : d));
  }
  for (const cb of dlSubs) cb();
}

export function useDownloads(): DownloadTask[] {
  return useSyncExternalStore(
    (cb) => {
      dlSubs.add(cb);
      return () => dlSubs.delete(cb);
    },
    () => dlList
  );
}

export function clearFinishedDownloads() {
  dlList = dlList.filter((d) => d.status === 'downloading' || d.status === 'saving');
  for (const cb of dlSubs) cb();
}

export function dismissDownload(id: string) {
  dlList = dlList.filter((d) => d.id !== id);
  for (const cb of dlSubs) cb();
}

export async function cancelVideoDownload(id: string) {
  const ctrl = browserControllers.get(id);
  if (ctrl) {
    ctrl.abort();
    browserControllers.delete(id);
  }
  if (isTauriApp()) {
    const t = await import('./tauriApi');
    await t.cancelDownloadNative(id).catch(() => {});
  }
  updateDl(id, { status: 'cancelled' });
}

export function formatBytes(n: number): string {
  if (!n || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = n;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function pickDownloadableStream(streams: VideoStream[], preferredIdx: number): VideoStream | null {
  const isDash = (s: VideoStream) => /\.mpd(?:\?|$)/i.test(s.url);
  const cur = streams[preferredIdx];
  if (cur && !isDash(cur)) return cur;
  return streams.find((s) => !isDash(s)) || null;
}

export async function startVideoDownload(
  seriesTitle: string,
  episodeNumber: number,
  stream: VideoStream
): Promise<{ path?: string; fileName: string }> {
  const cleanTitle = seriesTitle.replace(/\s*\[Uncensored\]$/i, '').trim() || 'LustWave';
  const safeBase = `${cleanTitle} Ep ${episodeNumber} (${stream.quality})`
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  const isHls = stream.container === 'hls' || /\.m3u8(?:\?|$)/i.test(stream.url);
  const fileName = `${safeBase}.mp4`;
  const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  updateDl(id, {
    title: `${cleanTitle} · Ep ${episodeNumber}`,
    fileName,
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    status: 'downloading',
    path: null,
    error: null
  });

  if (isTauriApp()) {
    try {
      const t = await import('./tauriApi');
      return await t.downloadVideoNative(
        { id, url: stream.url, source: stream.source, fileName, isHls },
        (patch) => updateDl(id, patch)
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('Cancel')) {
        updateDl(id, { status: 'cancelled' });
      } else {
        updateDl(id, { status: 'error', error: msg });
      }
      throw e;
    }
  }

  // Browser fallback (non-DASH MP4 stream via proxy)
  if (isHls) {
    updateDl(id, { status: 'error', error: 'Use desktop/Android app to save HLS streams offline' });
    throw new Error('HLS offline save requires desktop or Android app');
  }
  const ctrl = new AbortController();
  browserControllers.set(id, ctrl);
  try {
    const fetchUrl = stream.needsProxy ? stream.playbackUrl : buildStreamProxyUrl(stream.source, stream.url);
    const res = await fetch(fetchUrl, { signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length') || 0);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.length;
        updateDl(id, {
          downloadedBytes: received,
          totalBytes: total,
          percent: total > 0 ? (received / total) * 100 : 0
        });
      }
    }
    const blob = new Blob(chunks as BlobPart[], { type: 'video/mp4' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    updateDl(id, { percent: 100, status: 'done', path: `Downloads/${fileName}` });
    return { fileName, path: `Downloads/${fileName}` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    updateDl(id, { status: ctrl.signal.aborted ? 'cancelled' : 'error', error: msg });
    throw e;
  } finally {
    browserControllers.delete(id);
  }
}
