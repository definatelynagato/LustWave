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

export const DEFAULT_REGISTRY_URL =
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
  priority?: boolean;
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
  code?: string;
  installedAt: number;
}

export interface HostFetchResult {
  ok: boolean;
  status: number;
  url: string;
  headers: Record<string, string>;
  body: string;
}

interface RustStoreSnapshot {
  repos: InstalledRepo[];
  packages: InstalledPackage[];
  hasInstalled: boolean;
  labels: Record<string, string>;
  cachedHome?: HomeResponse | null;
  watched?: Record<string, boolean>;
  sourceOverrides?: Record<string, string>;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion?: string | null;
  releaseUrl?: string | null;
  updateAvailable: boolean;
}

export interface PkgUpdateInfo {
  id: string;
  repoUrl: string;
  name: string;
  installedVersion: string;
  latestVersion: string;
  pkg: RepoPackage;
}

export interface UpdateCheckResult {
  app: AppUpdateInfo;
  packages: PkgUpdateInfo[];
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
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
let reposState: InstalledRepo[] = isTauriApp() ? [] : readBrowserRepos();
let pkgsState: InstalledPackage[] = isTauriApp() ? [] : readBrowserPackages(reposState);
let labelsState: Record<string, string> = {};
let rustCachedHome: HomeResponse | null = null;
let storeReady = !isTauriApp();
const subs = new Set<() => void>();

function notify() {
  for (const cb of subs) cb();
}

function readBrowserRepos(): InstalledRepo[] {
  try {
    const raw = localStorage.getItem(REPOS_KEY);
    return raw ? (JSON.parse(raw) as InstalledRepo[]) : [];
  } catch {
    return [];
  }
}

function writeBrowserRepos(next: InstalledRepo[]) {
  reposState = next;
  try {
    localStorage.setItem(REPOS_KEY, JSON.stringify(next));
  } catch {}
}

function readBrowserPackages(repos: InstalledRepo[]): InstalledPackage[] {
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
  ready: boolean;
}

let snapshot: ExtensionSnapshot = {
  repos: reposState,
  packages: pkgsState,
  hasInstalled: pkgsState.length > 0,
  ready: storeReady
};

function mergeJsonStorage(key: string, incoming?: Record<string, unknown> | null) {
  if (!incoming || !Object.keys(incoming).length || typeof localStorage === 'undefined') return;
  try {
    const cur = JSON.parse(localStorage.getItem(key) || '{}') as Record<string, unknown>;
    localStorage.setItem(key, JSON.stringify({ ...incoming, ...cur }));
  } catch {}
}

function applyRustSnapshot(snap: RustStoreSnapshot) {
  reposState = snap.repos || [];
  pkgsState = snap.packages || [];
  labelsState = snap.labels || {};
  rustCachedHome = snap.cachedHome || null;
  mergeJsonStorage('lustwave.watched', snap.watched);
  mergeJsonStorage('lustwave.sourceOverrides.v1', snap.sourceOverrides);
  storeReady = true;
  snapshot = {
    repos: reposState,
    packages: pkgsState,
    hasInstalled: Boolean(snap.hasInstalled),
    ready: true
  };
  notify();
}

function rebuildBrowserSnapshot() {
  pkgsState = readBrowserPackages(reposState);
  snapshot = {
    repos: reposState,
    packages: pkgsState,
    hasInstalled: pkgsState.length > 0,
    ready: true
  };
  notify();
}

let hydratePromise: Promise<void> | null = null;
export function ensureStoreHydrated(): Promise<void> {
  if (!isTauriApp()) return Promise.resolve();
  if (!hydratePromise) {
    hydratePromise = invoke<RustStoreSnapshot>('ext_get_state')
      .then((snap) => {
        applyRustSnapshot(snap);
      })
      .catch(() => {
        storeReady = true;
        snapshot = { ...snapshot, ready: true };
        notify();
      });
  }
  return hydratePromise;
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
  if (isTauriApp()) return rustCachedHome;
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
  if (isTauriApp()) {
    rustCachedHome = home;
    return;
  }
  try {
    localStorage.setItem(HOME_CACHE_KEY, JSON.stringify({ home, updatedAt: Date.now() }));
  } catch {}
}

export function clearCachedHome() {
  rustCachedHome = null;
  if (isTauriApp()) {
    void invoke('ext_clear_home_cache').catch(() => {});
    return;
  }
  try {
    localStorage.removeItem(HOME_CACHE_KEY);
  } catch {}
}

// --- Browser-only Dev Worker Fallback (never used inside Tauri Rust builds) ---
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
      _pendingHttp.set(id, { resolve, reject });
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
    for (const k of Object.keys(res.headers || {})) lowHdrs[k.toLowerCase()] = res.headers[k];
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
    const factory = (function() {\n${factoryBody}\n    })();
    if (typeof factory !== 'function') throw new Error('Extension did not export a factory function');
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
        const out = await inst[msg.method].apply(inst, msg.args || []);
        _postMessage({ kind: 'callRes', id: msg.id, result: out });
      } catch (err) {
        _postMessage({ kind: 'callRes', id: msg.id, error: err && err.message ? err.message : String(err) });
      }
    }
  };
})();
`;
}

class BrowserExtensionHost {
  private worker: Worker;
  private callSeq = 1;
  private pendingCalls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private terminated = false;

  constructor(code: string) {
    const blob = new Blob([buildWorkerBootstrap(code)], { type: 'text/javascript' });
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
      } else if (msg.kind === 'http') {
        try {
          const result = await hostHttpFetch(msg.url, { method: msg.method, headers: msg.headers, body: msg.body });
          if (!this.terminated) this.worker.postMessage({ kind: 'httpRes', id: msg.id, result });
        } catch (err) {
          if (!this.terminated) {
            this.worker.postMessage({ kind: 'httpRes', id: msg.id, error: err instanceof Error ? err.message : String(err) });
          }
        }
      }
    };
  }

  call<T>(method: string, ...args: unknown[]): Promise<T> {
    if (this.terminated) return Promise.reject(new Error('Extension terminated'));
    const id = this.callSeq++;
    return new Promise<T>((resolve, reject) => {
      this.pendingCalls.set(id, { resolve: (v) => resolve(v as T), reject });
      this.worker.postMessage({ kind: 'call', id, method, args });
    });
  }

  dispose() {
    this.terminated = true;
    for (const p of this.pendingCalls.values()) p.reject(new Error('Extension unloaded'));
    this.pendingCalls.clear();
    this.worker.terminate();
  }
}

let activePkgId = '';
let activeHost: BrowserExtensionHost | null = null;
let activeMeta: { origins?: Record<string, string>; labels?: Record<string, string> } | null = null;

function resetBrowserWorker() {
  if (activeHost) {
    activeHost.dispose();
    activeHost = null;
  }
  activePkgId = '';
  activeMeta = null;
}

async function ensureBrowserHost(): Promise<BrowserExtensionHost> {
  const pkg = pkgsState[0];
  if (!pkg || !pkg.code) throw new Error('NO_EXTENSION');
  if (activeHost && activePkgId === pkg.id) return activeHost;
  resetBrowserWorker();
  const host = new BrowserExtensionHost(pkg.code);
  const meta = await host.call<{ origins?: Record<string, string>; labels?: Record<string, string> }>('getMeta');
  if (meta?.origins) await registerHostOrigins(meta.origins);
  activeHost = host;
  activePkgId = pkg.id;
  activeMeta = meta;
  return host;
}

if (typeof window !== 'undefined') {
  void ensureProxyBase().catch(() => {});
  if (isTauriApp()) {
    void ensureStoreHydrated();
  } else if (pkgsState.length > 0) {
    void ensureBrowserHost().catch(() => {});
  }
}

export function getMirrorDisplayName(code: string | null | undefined): string {
  if (!code) return 'Mirror 1';
  const low = code.toLowerCase();
  if (labelsState[low]) return labelsState[low];
  if (activeMeta?.labels?.[low]) return activeMeta.labels[low];
  const m = low.match(/^m(\d+)$/);
  if (m) return `Mirror ${m[1]}`;
  return 'Mirror';
}

function isPriorityFlag(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v > 0;
  if (typeof v === 'string') return ['true', '1', 'yes'].includes(v.trim().toLowerCase());
  return false;
}

// --- Repo & Package Store Operations ---
export async function fetchRegistryIndex(registryUrl = DEFAULT_REGISTRY_URL): Promise<RegistryRepoEntry[]> {
  if (isTauriApp()) {
    return invoke<RegistryRepoEntry[]>('ext_fetch_registry', { url: registryUrl });
  }
  const cleanUrl = registryUrl.trim();
  const res = await hostHttpFetch(cleanUrl, { timeoutMs: 15000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching registry`);
  const parsed = JSON.parse(res.body.replace(/^\uFEFF/, '')) as { repos?: RegistryRepoEntry[]; packages?: RepoPackage[]; id?: string; name?: string; description?: string; author?: string };
  if (Array.isArray(parsed?.repos)) {
    const out = parsed.repos.map((r) => ({
      ...r,
      priority: isPriorityFlag(r.priority),
      url: new URL(r.url, cleanUrl).toString()
    }));
    out.sort((a, b) => Number(Boolean(b.priority)) - Number(Boolean(a.priority)));
    return out;
  }
  if (Array.isArray(parsed?.packages)) {
    return [{ id: parsed.id || 'custom', name: parsed.name || 'Repository', subtitle: parsed.description, author: parsed.author, priority: true, url: cleanUrl }];
  }
  throw new Error('Invalid registry repo.json (missing repos array)');
}

export async function addOrRefreshRepo(repoUrl: string): Promise<InstalledRepo> {
  if (isTauriApp()) {
    const [repo, snap] = await invoke<[InstalledRepo, RustStoreSnapshot]>('ext_add_repo', { url: repoUrl });
    applyRustSnapshot(snap);
    return repo;
  }

  const cleanUrl = repoUrl.trim();
  const res = await hostHttpFetch(cleanUrl, { timeoutMs: 15000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching repo`);
  const raw = JSON.parse(res.body) as RepoManifest & { repos?: RegistryRepoEntry[] };
  if (Array.isArray(raw?.repos) && !Array.isArray(raw?.packages)) {
    let lastAdded: InstalledRepo | null = null;
    for (const entry of raw.repos) {
      lastAdded = await addOrRefreshRepo(new URL(entry.url, cleanUrl).toString());
    }
    if (!lastAdded) throw new Error('Registry contains no repositories');
    return lastAdded;
  }
  if (!raw || !Array.isArray(raw.packages)) throw new Error('Invalid repo.json format');
  const existing = reposState.find((r) => r.url === cleanUrl);
  const nextRepo: InstalledRepo = {
    url: cleanUrl,
    id: raw.id || cleanUrl,
    name: raw.name || 'Custom Repo',
    description: raw.description || '',
    author: raw.author || '',
    packages: raw.packages.map((pkg) => ({ ...pkg, entry: new URL(pkg.entry, cleanUrl).toString() })),
    installedIds: existing?.installedIds || [],
    updatedAt: Date.now()
  };
  writeBrowserRepos([nextRepo, ...reposState.filter((r) => r.url !== cleanUrl)]);
  rebuildBrowserSnapshot();
  return nextRepo;
}

export async function installPackageFromRepo(repoUrl: string, pkg: RepoPackage): Promise<InstalledPackage> {
  if (isTauriApp()) {
    const snap = await invoke<RustStoreSnapshot>('ext_install_pkg', { repoUrl, pkg });
    applyRustSnapshot(snap);
    return snap.packages[0] || { ...pkg, repoUrl, installedAt: Date.now() };
  }

  const res = await hostHttpFetch(pkg.entry, { timeoutMs: 20000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${pkg.name}`);
  const code = res.body;
  const probe = new BrowserExtensionHost(code);
  let meta: { origins?: Record<string, string> };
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
  localStorage.setItem(`${PKG_PREFIX}${pkg.id}`, JSON.stringify(installed));
  writeBrowserRepos(
    reposState.map((r) =>
      r.url === repoUrl
        ? { ...r, installedIds: r.installedIds.includes(pkg.id) ? r.installedIds : [...r.installedIds, pkg.id] }
        : r
    )
  );
  resetBrowserWorker();
  clearCachedHome();
  rebuildBrowserSnapshot();
  if (meta?.origins) await registerHostOrigins(meta.origins);
  return installed;
}

export async function installRecommendedRepo(providerUrl?: string): Promise<InstalledPackage> {
  if (isTauriApp()) {
    const snap = await invoke<RustStoreSnapshot>('ext_install_recommended', { providerUrl: providerUrl || null });
    applyRustSnapshot(snap);
    if (!snap.packages[0]) throw new Error('No extension package installed');
    return snap.packages[0];
  }

  let targetUrl = providerUrl;
  if (!targetUrl) {
    const entries = await fetchRegistryIndex(DEFAULT_REGISTRY_URL);
    const hit = entries.find((e) => e.priority) || entries[0];
    if (!hit?.url) throw new Error('Registry has no repositories');
    targetUrl = hit.url;
  }
  const repo = await addOrRefreshRepo(targetUrl);
  const pkg = repo.packages[0];
  if (!pkg) throw new Error('Provider repo contains no packages');
  return installPackageFromRepo(repo.url, pkg);
}

export async function uninstallPackage(pkgId: string) {
  if (isTauriApp()) {
    const snap = await invoke<RustStoreSnapshot>('ext_uninstall_pkg', { pkgId });
    applyRustSnapshot(snap);
    return;
  }
  try {
    localStorage.removeItem(`${PKG_PREFIX}${pkgId}`);
  } catch {}
  writeBrowserRepos(
    reposState.map((r) => ({ ...r, installedIds: r.installedIds.filter((id) => id !== pkgId) }))
  );
  resetBrowserWorker();
  clearCachedHome();
  rebuildBrowserSnapshot();
}

export function syncWatchedEpisode(epId: string) {
  if (isTauriApp()) {
    void invoke('ext_mark_watched', { epId }).catch(() => {});
  }
}

export function syncSourceOverride(itemId: string, source: string | null) {
  if (isTauriApp()) {
    void invoke('ext_set_source_override', { itemId, source }).catch(() => {});
  }
}

function isNewerSemver(candidate: string, current: string): boolean {
  const parse = (v: string) =>
    v.trim().replace(/^v/i, '').split(/[.\-+]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
  const a = parse(candidate);
  const b = parse(current);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (isTauriApp()) {
    const res = await invoke<UpdateCheckResult & { snapshot?: RustStoreSnapshot }>('ext_check_updates');
    if (res.snapshot) applyRustSnapshot(res.snapshot);
    return { app: res.app, packages: res.packages || [] };
  }

  const pkgUpdates: PkgUpdateInfo[] = [];
  const installedMap = new Map(pkgsState.map((p) => [p.id, p]));
  for (const r of [...reposState]) {
    try {
      const refreshed = await addOrRefreshRepo(r.url);
      for (const pkg of refreshed.packages) {
        const inst = installedMap.get(pkg.id);
        if (inst && isNewerSemver(pkg.version, inst.version)) {
          pkgUpdates.push({
            id: pkg.id,
            repoUrl: refreshed.url,
            name: pkg.name,
            installedVersion: inst.version,
            latestVersion: pkg.version,
            pkg
          });
        }
      }
    } catch {}
  }
  return {
    app: { currentVersion: '1.0.0', latestVersion: null, releaseUrl: null, updateAvailable: false },
    packages: pkgUpdates
  };
}

export async function removeRepo(repoUrl: string) {
  if (isTauriApp()) {
    const snap = await invoke<RustStoreSnapshot>('ext_remove_repo', { repoUrl });
    applyRustSnapshot(snap);
    return;
  }
  const target = reposState.find((r) => r.url === repoUrl);
  if (target) {
    for (const id of target.installedIds || []) {
      try { localStorage.removeItem(`${PKG_PREFIX}${id}`); } catch {}
    }
  }
  writeBrowserRepos(reposState.filter((r) => r.url !== repoUrl));
  resetBrowserWorker();
  clearCachedHome();
  rebuildBrowserSnapshot();
}

// --- Extension API Calls (Rust QuickJS in Tauri, Browser Worker fallback in dev) ---
function makeProxyUrl(proxyBase: string, sourceCode: string, rawUrl: string): string {
  return `${proxyBase}?src=${encodeURIComponent(sourceCode)}&url=${encodeURIComponent(rawUrl)}`;
}

async function callExt<T>(method: string, payload?: unknown): Promise<T> {
  await ensureProxyBase();
  if (isTauriApp()) {
    await ensureStoreHydrated();
    const argsJson = payload === undefined ? '[]' : JSON.stringify([payload]);
    return invoke<T>('ext_call', { method, argsJson });
  }
  const host = await ensureBrowserHost();
  return payload === undefined ? host.call<T>(method) : host.call<T>(method, payload);
}

export const extensionRuntime = {
  async getHome(): Promise<HomeResponse> {
    const data = await callExt<HomeResponse>('getHome');
    writeCachedHome(data);
    return data;
  },

  async search(q: string, page = 1, source?: string): Promise<SearchResponse> {
    return callExt<SearchResponse>('search', { q, page, source });
  },

  async getDetail(target: MediaItem, source?: string, forceRefresh = false): Promise<MediaDetail> {
    return callExt<MediaDetail>('getDetail', { target, source, forceRefresh });
  },

  async switchSource(target: MediaItem | MediaDetail, source: string, customUrl?: string): Promise<MediaDetail> {
    return callExt<MediaDetail>('switchSource', { target, source, customUrl });
  },

  async findMirrors(target: MediaItem | MediaDetail): Promise<{ availableSources: SourceRef[] }> {
    return callExt<{ availableSources: SourceRef[] }>('findMirrors', { target });
  },

  async getSimilar(target: MediaDetail, limit = 14): Promise<{ items: MediaItem[] }> {
    return callExt<{ items: MediaItem[] }>('getSimilar', { target, limit });
  },

  async getVideoSources(episode: Episode, source?: string, fast = false): Promise<{ streams: VideoStream[] }> {
    if (isTauriApp()) {
      // Rust already computes proxy playbackUrls natively on streams & subtitles
      return callExt<{ streams: VideoStream[] }>('getVideoSources', { episode, source, fast });
    }
    const proxyBase = await ensureProxyBase();
    const res = await callExt<{ streams: VideoStream[] }>('getVideoSources', { episode, source, fast });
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
    return callExt<{ section: string; page: number; items: MediaItem[] }>('browse', { section, page });
  }
};
