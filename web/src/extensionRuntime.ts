import { invoke } from '@tauri-apps/api/core';
import { useSyncExternalStore } from 'react';
import type {
  Episode,
  HomeResponse,
  MediaDetail,
  MediaItem,
  SearchResponse,
  SourceRef,
  SubtitleTrack,
  VideoStream
} from './types';

export const UNIFIED_REPO_URL =
  'https://raw.githubusercontent.com/definatelynagato/LustWave-Sources/main/repo.json';

const REPOS_KEY = 'lustwave.repos.v1';
const PKG_PREFIX = 'lustwave.extPkg.v1.';
const HOME_CACHE_KEY = 'lustwave.homeCache.v1';

export interface RepoPackage {
  id: string;
  name: string;
  subtitle?: string;
  description?: string;
  version: string;
  sourcesCount?: number;
  entry: string;
}

export interface RegistryRepoEntry {
  id: string;
  name: string;
  subtitle?: string;
  author?: string;
  url: string;
}

export interface RepoManifest {
  id: string;
  name: string;
  description?: string;
  version?: string;
  author?: string;
  packages: RepoPackage[];
}

export interface InstalledRepo {
  url: string;
  id: string;
  name: string;
  description?: string;
  author?: string;
  packages: RepoPackage[];
  installedIds: string[];
  updatedAt: number;
}

export interface InstalledPackage {
  id: string;
  repoUrl: string;
  name: string;
  subtitle?: string;
  version: string;
  sourcesCount?: number;
  entry: string;
  code: string;
  installedAt: number;
}

export interface HostFetchResult {
  ok: boolean;
  status: number;
  url: string;
  headers: Record<string, string>;
  body: string;
}

export const isTauriApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let cachedProxyBase = '';
const proxySubs = new Set<() => void>();

export async function ensureProxyBase(): Promise<string> {
  if (!cachedProxyBase) {
    if (isTauriApp()) {
      cachedProxyBase = await invoke<string>('get_proxy_base');
    } else if (typeof window !== 'undefined') {
      cachedProxyBase = `${window.location.origin}/api/proxy`;
    }
    for (const cb of proxySubs) cb();
  }
  return cachedProxyBase;
}

export function getCachedProxyBase(): string {
  return cachedProxyBase;
}

export function useProxyBase(): string {
  return useSyncExternalStore(
    (cb) => {
      proxySubs.add(cb);
      return () => proxySubs.delete(cb);
    },
    getCachedProxyBase
  );
}

export async function hostHttpFetch(
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }
): Promise<HostFetchResult> {
  if (isTauriApp()) {
    return invoke<HostFetchResult>('http_fetch', {
      req: {
        url,
        method: init?.method || 'GET',
        headers: init?.headers || {},
        body: typeof init?.body === 'string' ? init.body : undefined,
        timeout_ms: init?.timeoutMs || 15000
      }
    });
  }

  // Dev / standalone browser server relay
  const res = await fetch('/api/ext-fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      method: init?.method || 'GET',
      headers: init?.headers || {},
      body: typeof init?.body === 'string' ? init.body : undefined,
      timeoutMs: init?.timeoutMs || 15000
    })
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as HostFetchResult;
}

async function registerHostOrigins(origins: Record<string, string>) {
  if (!origins || !Object.keys(origins).length) return;
  if (isTauriApp()) {
    await invoke('set_source_origins', { origins }).catch(() => {});
  } else {
    await fetch('/api/origins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origins })
    }).catch(() => {});
  }
}

// --- Storage & Subscription Store ---
let reposState: InstalledRepo[] = readRepos();
let pkgsState: InstalledPackage[] = readPackages(reposState);
const subs = new Set<() => void>();

function notify() {
  for (const cb of subs) cb();
}

function readRepos(): InstalledRepo[] {
  try {
    const raw = localStorage.getItem(REPOS_KEY);
    return raw ? (JSON.parse(raw) as InstalledRepo[]) : [];
  } catch {
    return [];
  }
}

function writeRepos(next: InstalledRepo[]) {
  reposState = next;
  try {
    localStorage.setItem(REPOS_KEY, JSON.stringify(next));
  } catch {}
}

function readPackages(repos: InstalledRepo[]): InstalledPackage[] {
  const out: InstalledPackage[] = [];
  const seen = new Set<string>();
  for (const r of repos) {
    for (const id of r.installedIds || []) {
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const raw = localStorage.getItem(`${PKG_PREFIX}${id}`);
        if (raw) out.push(JSON.parse(raw) as InstalledPackage);
      } catch {}
    }
  }
  return out;
}

export interface ExtensionSnapshot {
  repos: InstalledRepo[];
  packages: InstalledPackage[];
  hasInstalled: boolean;
}

let snapshot: ExtensionSnapshot = {
  repos: reposState,
  packages: pkgsState,
  hasInstalled: pkgsState.length > 0
};

function rebuildSnapshot() {
  pkgsState = readPackages(reposState);
  snapshot = {
    repos: reposState,
    packages: pkgsState,
    hasInstalled: pkgsState.length > 0
  };
  notify();
}

export function getExtensionSnapshot(): ExtensionSnapshot {
  return snapshot;
}

export function useExtensions(): ExtensionSnapshot {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    getExtensionSnapshot
  );
}

export function readCachedHome(): HomeResponse | null {
  try {
    const raw = localStorage.getItem(HOME_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { home: HomeResponse; updatedAt: number };
    return parsed?.home || null;
  } catch {
    return null;
  }
}

export function writeCachedHome(home: HomeResponse) {
  try {
    localStorage.setItem(HOME_CACHE_KEY, JSON.stringify({ home, updatedAt: Date.now() }));
  } catch {}
}

export function clearCachedHome() {
  try {
    localStorage.removeItem(HOME_CACHE_KEY);
  } catch {}
}

// --- Sandboxed Worker Runner ---
function toClassicFactoryBody(esmCode: string): string {
  const trimmed = esmCode.trim();
  const namedDefault = trimmed.replace(
    /export\s*\{\s*([A-Za-z0-9_$]+)\s+as\s+default\s*\}\s*;?\s*$/,
    'return $1;'
  );
  if (namedDefault !== trimmed) return namedDefault;

  if (/\bexport\s+default\s+/.test(trimmed)) {
    return trimmed.replace(/\bexport\s+default\s+/, 'return ');
  }
  return `${trimmed}\nif (typeof createExtension === 'function') return createExtension;\nif (typeof __LUSTWAVE_EXTENSION__ === 'function') return __LUSTWAVE_EXTENSION__;\nreturn null;`;
}

function buildWorkerBootstrap(extCode: string): string {
  const factoryBody = toClassicFactoryBody(extCode);
  return `
'use strict';
(function() {
  const _postMessage = self.postMessage.bind(self);
  const _pendingHttp = new Map();
  let _httpSeq = 1;

  // Lock down direct network/import globals inside extension sandbox
  try {
    self.fetch = undefined;
    self.XMLHttpRequest = undefined;
    self.WebSocket = undefined;
    self.EventSource = undefined;
    self.importScripts = undefined;
  } catch {}

  async function bridgedFetch(url, init) {
    const id = _httpSeq++;
    const hdrs = {};
    if (init && init.headers) {
      if (typeof init.headers.forEach === 'function') {
        init.headers.forEach((v, k) => { hdrs[k] = String(v); });
      } else if (Array.isArray(init.headers)) {
        for (const pair of init.headers) hdrs[pair[0]] = String(pair[1]);
      } else {
        for (const k of Object.keys(init.headers)) hdrs[k] = String(init.headers[k]);
      }
    }

    const res = await new Promise((resolve, reject) => {
      let aborted = false;
      const sig = init && init.signal;
      if (sig && sig.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      const onAbort = () => {
        if (aborted) return;
        aborted = true;
        _pendingHttp.delete(id);
        reject(new Error('Aborted'));
      };
      if (sig && typeof sig.addEventListener === 'function') {
        sig.addEventListener('abort', onAbort, { once: true });
      }
      _pendingHttp.set(id, {
        resolve: (val) => {
          if (sig && typeof sig.removeEventListener === 'function') sig.removeEventListener('abort', onAbort);
          if (!aborted) resolve(val);
        },
        reject: (err) => {
          if (sig && typeof sig.removeEventListener === 'function') sig.removeEventListener('abort', onAbort);
          if (!aborted) reject(err);
        }
      });
      _postMessage({
        kind: 'http',
        id,
        url: String(url),
        method: (init && init.method) || 'GET',
        headers: hdrs,
        body: init && typeof init.body === 'string' ? init.body : undefined
      });
    });

    const lowHdrs = {};
    for (const k of Object.keys(res.headers || {})) {
      lowHdrs[k.toLowerCase()] = res.headers[k];
    }

    return {
      ok: Boolean(res.ok),
      status: Number(res.status || 0),
      url: String(res.url || url),
      headers: {
        get(k) { return lowHdrs[String(k || '').toLowerCase()] ?? null; },
        forEach(cb) { for (const k of Object.keys(lowHdrs)) cb(lowHdrs[k], k); }
      },
      async text() { return String(res.body || ''); },
      async json() { return JSON.parse(String(res.body || 'null')); }
    };
  }

  let _extInstance = null;
  function getInstance() {
    if (_extInstance) return _extInstance;
    const factory = (function() {
${factoryBody}
    })();
    if (typeof factory !== 'function') {
      throw new Error('Extension did not export a factory function');
    }
    _extInstance = factory({ fetchImpl: bridgedFetch });
    return _extInstance;
  }

  self.onmessage = async function(ev) {
    const msg = ev.data || {};
    if (msg.kind === 'httpRes') {
      const p = _pendingHttp.get(msg.id);
      if (!p) return;
      _pendingHttp.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error));
      else p.resolve(msg.result);
      return;
    }

    if (msg.kind === 'call') {
      try {
        const inst = getInstance();
        const fn = inst[msg.method];
        if (typeof fn !== 'function') {
          throw new Error('Unknown extension method: ' + msg.method);
        }
        const out = await fn.apply(inst, msg.args || []);
        _postMessage({ kind: 'callRes', id: msg.id, result: out });
      } catch (err) {
        _postMessage({
          kind: 'callRes',
          id: msg.id,
          error: err && err.message ? err.message : String(err)
        });
      }
    }
  };
})();
`;
}

class SandboxedExtensionHost {
  private worker: Worker;
  private callSeq = 1;
  private pendingCalls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private terminated = false;

  constructor(code: string) {
    const boot = buildWorkerBootstrap(code);
    const blob = new Blob([boot], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    this.worker = new Worker(url);
    URL.revokeObjectURL(url);

    this.worker.onmessage = async (ev: MessageEvent) => {
      const msg = ev.data || {};
      if (msg.kind === 'callRes') {
        const p = this.pendingCalls.get(msg.id);
        if (!p) return;
        this.pendingCalls.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
        return;
      }

      if (msg.kind === 'http') {
        try {
          const result = await hostHttpFetch(msg.url, {
            method: msg.method,
            headers: msg.headers,
            body: msg.body
          });
          if (!this.terminated) {
            this.worker.postMessage({ kind: 'httpRes', id: msg.id, result });
          }
        } catch (err) {
          if (!this.terminated) {
            this.worker.postMessage({
              kind: 'httpRes',
              id: msg.id,
              error: err instanceof Error ? err.message : String(err)
            });
          }
        }
      }
    };

    this.worker.onerror = (err) => {
      for (const p of this.pendingCalls.values()) {
        p.reject(new Error(err.message || 'Extension worker failed'));
      }
      this.pendingCalls.clear();
    };
  }

  call<T>(method: string, ...args: unknown[]): Promise<T> {
    if (this.terminated) return Promise.reject(new Error('Extension terminated'));
    const id = this.callSeq++;
    return new Promise<T>((resolve, reject) => {
      this.pendingCalls.set(id, {
        resolve: (v) => resolve(v as T),
        reject
      });
      this.worker.postMessage({ kind: 'call', id, method, args });
    });
  }

  dispose() {
    this.terminated = true;
    for (const p of this.pendingCalls.values()) {
      p.reject(new Error('Extension unloaded'));
    }
    this.pendingCalls.clear();
    this.worker.terminate();
  }
}

let activePkgId = '';
let activeHost: SandboxedExtensionHost | null = null;
let activeMeta: { origins?: Record<string, string>; labels?: Record<string, string> } | null = null;

function resetRuntimeWorker() {
  if (activeHost) {
    activeHost.dispose();
    activeHost = null;
  }
  activePkgId = '';
  activeMeta = null;
}

async function ensureActiveHost(): Promise<SandboxedExtensionHost> {
  const pkg = pkgsState[0];
  if (!pkg) {
    throw new Error('NO_EXTENSION');
  }
  if (activeHost && activePkgId === pkg.id) {
    return activeHost;
  }
  resetRuntimeWorker();
  const host = new SandboxedExtensionHost(pkg.code);
  const meta = await host.call<{ origins?: Record<string, string>; labels?: Record<string, string> }>('getMeta');
  if (meta?.origins) {
    await registerHostOrigins(meta.origins);
  }
  activeHost = host;
  activePkgId = pkg.id;
  activeMeta = meta;
  return host;
}

if (typeof window !== 'undefined') {
  void ensureProxyBase().catch(() => {});
  if (pkgsState.length > 0) {
    void ensureActiveHost().catch(() => {});
  }
}

export function getMirrorDisplayName(code: string | null | undefined): string {
  if (!code) return 'Mirror 1';
  const low = code.toLowerCase();
  if (activeMeta?.labels?.[low]) return activeMeta.labels[low];
  const m = low.match(/^m(\d+)$/);
  if (m) return `Mirror ${m[1]}`;
  return 'Mirror';
}

// --- Repo & Package Store Operations ---
export async function fetchRegistryIndex(registryUrl = UNIFIED_REPO_URL): Promise<RegistryRepoEntry[]> {
  const cleanUrl = registryUrl.trim();
  const res = await hostHttpFetch(cleanUrl, { timeoutMs: 15000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching registry`);
  const parsed = JSON.parse(res.body) as { repos?: RegistryRepoEntry[]; packages?: RepoPackage[] };
  if (Array.isArray(parsed?.repos)) {
    return parsed.repos.map((r) => ({
      ...r,
      url: new URL(r.url, cleanUrl).toString()
    }));
  }
  // Fallback if a single-provider repo.json URL is passed directly
  if (Array.isArray(parsed?.packages)) {
    return [{ id: 'custom', name: 'Repository', url: cleanUrl }];
  }
  throw new Error('Invalid registry repo.json (missing repos array)');
}

export async function fetchRepoManifest(repoUrl: string): Promise<RepoManifest> {
  const cleanUrl = repoUrl.trim();
  const res = await hostHttpFetch(cleanUrl, { timeoutMs: 15000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching repo`);
  const parsed = JSON.parse(res.body) as RepoManifest & { repos?: RegistryRepoEntry[] };
  if (Array.isArray(parsed?.repos) && !Array.isArray(parsed?.packages)) {
    const first = parsed.repos[0];
    if (!first?.url) throw new Error('Registry has no repositories');
    return fetchRepoManifest(new URL(first.url, cleanUrl).toString());
  }
  if (!parsed || !Array.isArray(parsed.packages)) {
    throw new Error('Invalid repo.json format (missing packages array)');
  }
  const normalizedPkgs = parsed.packages.map((pkg) => ({
    ...pkg,
    entry: new URL(pkg.entry, cleanUrl).toString()
  }));
  return {
    id: parsed.id || cleanUrl,
    name: parsed.name || 'Custom Repo',
    description: parsed.description || '',
    version: parsed.version || '1.0.0',
    author: parsed.author || '',
    packages: normalizedPkgs
  };
}

export async function addOrRefreshRepo(repoUrl: string): Promise<InstalledRepo> {
  const cleanUrl = repoUrl.trim();
  const res = await hostHttpFetch(cleanUrl, { timeoutMs: 15000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching repo`);
  const raw = JSON.parse(res.body) as RepoManifest & { repos?: RegistryRepoEntry[] };

  // If user pasted a Registry URL, add all provider repos listed in it
  if (Array.isArray(raw?.repos) && !Array.isArray(raw?.packages)) {
    let lastAdded: InstalledRepo | null = null;
    for (const entry of raw.repos) {
      const targetUrl = new URL(entry.url, cleanUrl).toString();
      lastAdded = await addOrRefreshRepo(targetUrl);
    }
    if (!lastAdded) throw new Error('Registry contains no repositories');
    return lastAdded;
  }

  if (!raw || !Array.isArray(raw.packages)) {
    throw new Error('Invalid repo.json format (missing packages array)');
  }
  const manifest: RepoManifest = {
    id: raw.id || cleanUrl,
    name: raw.name || 'Custom Repo',
    description: raw.description || '',
    version: raw.version || '1.0.0',
    author: raw.author || '',
    packages: raw.packages.map((pkg) => ({
      ...pkg,
      entry: new URL(pkg.entry, cleanUrl).toString()
    }))
  };
  const existing = reposState.find((r) => r.url === cleanUrl);
  const nextRepo: InstalledRepo = {
    url: cleanUrl,
    id: manifest.id,
    name: manifest.name,
    description: manifest.description,
    author: manifest.author,
    packages: manifest.packages,
    installedIds: existing?.installedIds || [],
    updatedAt: Date.now()
  };
  const nextList = [nextRepo, ...reposState.filter((r) => r.url !== cleanUrl)];
  writeRepos(nextList);
  rebuildSnapshot();
  return nextRepo;
}

export async function installPackageFromRepo(repoUrl: string, pkg: RepoPackage): Promise<InstalledPackage> {
  const res = await hostHttpFetch(pkg.entry, { timeoutMs: 20000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${pkg.name}`);
  const code = res.body;
  if (!code || code.length < 40) {
    throw new Error('Downloaded extension bundle is empty');
  }

  // Validate inside sandboxed Worker before persisting
  const probe = new SandboxedExtensionHost(code);
  let meta: { origins?: Record<string, string>; labels?: Record<string, string> };
  try {
    meta = await probe.call('getMeta');
  } finally {
    probe.dispose();
  }

  const installed: InstalledPackage = {
    id: pkg.id,
    repoUrl,
    name: pkg.name,
    subtitle: pkg.subtitle,
    version: pkg.version,
    sourcesCount: pkg.sourcesCount,
    entry: pkg.entry,
    code,
    installedAt: Date.now()
  };

  try {
    localStorage.setItem(`${PKG_PREFIX}${pkg.id}`, JSON.stringify(installed));
  } catch (e) {
    throw new Error(`Storage error saving extension: ${e}`);
  }

  // Attach installed ID to repo record
  const nextRepos = reposState.map((r) => {
    if (r.url !== repoUrl) return r;
    const ids = r.installedIds.includes(pkg.id) ? r.installedIds : [...r.installedIds, pkg.id];
    return { ...r, installedIds: ids, updatedAt: Date.now() };
  });
  writeRepos(nextRepos);
  resetRuntimeWorker();
  clearCachedHome();
  rebuildSnapshot();

  if (meta?.origins) {
    await registerHostOrigins(meta.origins);
  }
  return installed;
}

export async function installUnifiedRepoOneTap(providerUrl?: string): Promise<InstalledPackage> {
  let targetUrl = providerUrl;
  if (!targetUrl) {
    const entries = await fetchRegistryIndex(UNIFIED_REPO_URL);
    const hit = entries.find((e) => e.id === 'unified-repo') || entries[0];
    if (!hit?.url) throw new Error('Registry has no Unified Repo entry');
    targetUrl = hit.url;
  }
  const repo = await addOrRefreshRepo(targetUrl);
  const pkg = repo.packages[0];
  if (!pkg) throw new Error('Provider repo contains no packages');
  return installPackageFromRepo(repo.url, pkg);
}

export function uninstallPackage(pkgId: string) {
  try {
    localStorage.removeItem(`${PKG_PREFIX}${pkgId}`);
  } catch {}
  writeRepos(
    reposState.map((r) => ({
      ...r,
      installedIds: r.installedIds.filter((id) => id !== pkgId)
    }))
  );
  resetRuntimeWorker();
  clearCachedHome();
  rebuildSnapshot();
}

export function removeRepo(repoUrl: string) {
  const target = reposState.find((r) => r.url === repoUrl);
  if (target) {
    for (const id of target.installedIds || []) {
      try {
        localStorage.removeItem(`${PKG_PREFIX}${id}`);
      } catch {}
    }
  }
  writeRepos(reposState.filter((r) => r.url !== repoUrl));
  resetRuntimeWorker();
  clearCachedHome();
  rebuildSnapshot();
}

// --- Extension API Calls ---
function makeProxyUrl(proxyBase: string, sourceCode: string, rawUrl: string): string {
  return `${proxyBase}?src=${encodeURIComponent(sourceCode)}&url=${encodeURIComponent(rawUrl)}`;
}

export const extensionRuntime = {
  async getHome(): Promise<HomeResponse> {
    await ensureProxyBase();
    const host = await ensureActiveHost();
    const data = await host.call<HomeResponse>('getHome');
    writeCachedHome(data);
    return data;
  },

  async search(q: string, page = 1, source?: string): Promise<SearchResponse> {
    await ensureProxyBase();
    const host = await ensureActiveHost();
    return host.call<SearchResponse>('search', { q, page, source });
  },

  async getDetail(target: MediaItem, source?: string, forceRefresh = false): Promise<MediaDetail> {
    await ensureProxyBase();
    const host = await ensureActiveHost();
    return host.call<MediaDetail>('getDetail', { target, source, forceRefresh });
  },

  async switchSource(target: MediaItem | MediaDetail, source: string, customUrl?: string): Promise<MediaDetail> {
    await ensureProxyBase();
    const host = await ensureActiveHost();
    return host.call<MediaDetail>('switchSource', { target, source, customUrl });
  },

  async findMirrors(target: MediaItem | MediaDetail): Promise<{ availableSources: SourceRef[] }> {
    const host = await ensureActiveHost();
    return host.call<{ availableSources: SourceRef[] }>('findMirrors', { target });
  },

  async getSimilar(target: MediaDetail, limit = 14): Promise<{ items: MediaItem[] }> {
    const host = await ensureActiveHost();
    return host.call<{ items: MediaItem[] }>('getSimilar', { target, limit });
  },

  async getVideoSources(episode: Episode, source?: string, fast = false): Promise<{ streams: VideoStream[] }> {
    const proxyBase = await ensureProxyBase();
    const host = await ensureActiveHost();
    const res = await host.call<{ streams: VideoStream[] }>('getVideoSources', { episode, source, fast });
    return {
      streams: (res.streams || []).map((s) => {
        const needsProxy = Boolean(s.needsProxy);
        const subtitles: SubtitleTrack[] = (s.subtitles || []).map((sub) => {
          const subNeedsProxy = sub.format !== 'ass' || needsProxy;
          return {
            ...sub,
            needsProxy: subNeedsProxy,
            playbackUrl: subNeedsProxy ? makeProxyUrl(proxyBase, s.source, sub.url) : sub.url
          };
        });
        return {
          ...s,
          playbackUrl: needsProxy ? makeProxyUrl(proxyBase, s.source, s.url) : s.url,
          subtitles
        };
      })
    };
  },

  async browse(section: string, page = 2): Promise<{ section: string; page: number; items: MediaItem[] }> {
    await ensureProxyBase();
    const host = await ensureActiveHost();
    return host.call<{ section: string; page: number; items: MediaItem[] }>('browse', { section, page });
  }
};
