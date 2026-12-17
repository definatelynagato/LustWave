import { useEffect, useRef, useState, type FormEvent } from 'react';
import confetti from 'canvas-confetti';
import {
  Check,
  Download,
  Loader2,
  PackageCheck,
  Plus,
  RefreshCw,
  Sparkles,
  Store,
  Trash2,
  X
} from 'lucide-react';
import { toast } from 'sonner';
import { clearApiCaches, playToySfx } from '../api';
import {
  addOrRefreshRepo,
  checkForUpdates,
  fetchRegistryIndex,
  installPackageFromRepo,
  installRecommendedRepo,
  removeRepo,
  uninstallPackage,
  useExtensions,
  type RegistryRepoEntry,
  type RepoPackage,
  type UpdateCheckResult
} from '../extensionRuntime';

interface StoreModalProps {
  open: boolean;
  updateInfo?: UpdateCheckResult | null;
  onUpdateInfo?: (info: UpdateCheckResult) => void;
  onClose: () => void;
  onChanged: () => void;
}

export function StoreModal({ open, updateInfo, onUpdateInfo, onClose, onChanged }: StoreModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { repos, packages } = useExtensions();
  const [repoInput, setRepoInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [registryEntries, setRegistryEntries] = useState<RegistryRepoEntry[]>([]);
  const [loadingRegistry, setLoadingRegistry] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoadingRegistry(true);
    fetchRegistryIndex()
      .then((entries) => alive && setRegistryEntries(entries))
      .catch(() => {})
      .finally(() => alive && setLoadingRegistry(false));
    checkForUpdates()
      .then((res) => alive && onUpdateInfo?.(res))
      .catch(() => {});
    return () => { alive = false; };
  }, [open]);

  if (!open) return null;

  const installedById = new Map(packages.map((p) => [p.id, p]));
  const installedIds = new Set(packages.map((p) => p.id));
  const pkgUpdatesById = new Map((updateInfo?.packages || []).map((u) => [u.id, u]));
  const addedUrls = new Set(repos.map((r) => r.url));
  const availableRegistryEntries = registryEntries.filter((e) => !addedUrls.has(e.url));

  async function handleCheckUpdates() {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    playToySfx('pop');
    try {
      const res = await checkForUpdates();
      onUpdateInfo?.(res);
      const count = (res.app.updateAvailable ? 1 : 0) + res.packages.length;
      toast(count > 0 ? `${count} update${count === 1 ? '' : 's'} ready!` : 'Everything is up to date!');
    } catch (err) {
      toast(`Update check failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCheckingUpdates(false);
    }
  }

  async function handleAddRepo(e: FormEvent) {
    e.preventDefault();
    const url = repoInput.trim();
    if (!url || adding) return;
    setAdding(true);
    playToySfx('pop');
    try {
      const repo = await addOrRefreshRepo(url);
      setRepoInput('');
      toast(`Added ${repo.name} (${repo.packages.length} package${repo.packages.length === 1 ? '' : 's'})`);
    } catch (err) {
      toast(`Could not load repo: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAdding(false);
    }
  }

  async function handleRegistryInstall(entry: RegistryRepoEntry) {
    const key = `reg:${entry.id}`;
    if (busyKey) return;
    setBusyKey(key);
    playToySfx('pop');
    try {
      await installRecommendedRepo(entry.url);
      clearApiCaches();
      playToySfx('fanfare');
      confetti({ particleCount: 70, spread: 75, origin: { y: 0.6 } });
      toast(`${entry.name} installed!`);
      onChanged();
      onClose();
    } catch (err) {
      toast(`Install failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleInstallPkg(repoUrl: string, pkg: RepoPackage) {
    if (busyKey) return;
    setBusyKey(`pkg:${pkg.id}`);
    playToySfx('pop');
    try {
      await installPackageFromRepo(repoUrl, pkg);
      clearApiCaches();
      playToySfx('fanfare');
      toast(`${pkg.name} installed!`);
      onChanged();
    } catch (err) {
      toast(`Install failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRefreshRepo(url: string) {
    if (busyKey) return;
    setBusyKey(`ref:${url}`);
    playToySfx('pop');
    try {
      const repo = await addOrRefreshRepo(url);
      toast(`Refreshed ${repo.name}`);
    } catch (err) {
      toast(`Refresh failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-0 m-0 flex h-[100dvh] max-h-none w-screen max-w-none items-center justify-center border-0 bg-black/45 p-3 backdrop-blur-xs outline-none"
    >
      <div className="retro-panel flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-[#fff9ee] text-[#2b2038]">
        <div className="flex items-center justify-between gap-3 border-b-2 border-[#2b2038] bg-[#ffd166] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border-2 border-[#2b2038] bg-[#ff5a79] text-white">
              <Store className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold">LustWave Store</h2>
              <p className="text-[11px] font-bold opacity-75">
                Browse registry repositories or paste any custom repo link
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={checkingUpdates}
              onClick={() => void handleCheckUpdates()}
              title="Check for app & extension updates"
              className="retro-btn font-display inline-flex cursor-pointer items-center gap-1 rounded-xl bg-white px-2.5 py-1.5 text-xs font-bold text-[#2b2038] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Check Updates</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playToySfx('pop');
                onClose();
              }}
              aria-label="Close store"
              className="retro-btn cursor-pointer rounded-xl bg-[#ff5a79] p-1.5 text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {updateInfo?.app.updateAvailable && updateInfo.app.latestVersion && (
            <div className="retro-card flex flex-col justify-between gap-3 rounded-2xl bg-[#ffd166] p-3.5 sm:flex-row sm:items-center">
              <div className="space-y-0.5">
                <span className="font-display text-sm font-bold text-[#2b2038]">
                  LustWave v{updateInfo.app.latestVersion} is out!
                </span>
                <p className="text-xs font-bold text-[#2b2038]/80">
                  Running v{updateInfo.app.currentVersion}. Grab the latest EXE or APK from GitHub Releases.
                </p>
              </div>
              {updateInfo.app.releaseUrl && (
                <a
                  href={updateInfo.app.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="retro-btn font-display inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#ff5a79] px-3.5 py-2 text-xs font-bold text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Open Release</span>
                </a>
              )}
            </div>
          )}
          <form onSubmit={handleAddRepo} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="Paste repository URL (https://.../repo.json)"
              className="flex-1 rounded-xl border-2 border-[#2b2038] bg-white px-3 py-2 text-xs font-bold text-[#2b2038] placeholder:text-[#2b2038]/40 focus:outline-none focus:ring-2 focus:ring-[#4cc9f0]"
            />
            <button
              type="submit"
              disabled={adding || !repoInput.trim()}
              className="retro-btn font-display inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#2ec4b6] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              {adding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              <span>Add Repo</span>
            </button>
          </form>

          {loadingRegistry && registryEntries.length === 0 && (
            <div className="flex items-center justify-center gap-2 rounded-2xl border-2 border-[#2b2038]/15 bg-white p-4 text-xs font-bold text-[#2b2038]/65">
              <Loader2 className="h-4 w-4 animate-spin text-[#ff5a79]" />
              <span>Loading LustWave Sources registry...</span>
            </div>
          )}

          {availableRegistryEntries.map((entry) => (
            <div
              key={entry.url}
              className="retro-card flex flex-col justify-between gap-3 rounded-2xl bg-gradient-to-r from-[#ffe5ec] via-[#fff9ee] to-[#e0f7fa] p-4 sm:flex-row sm:items-center"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-[#ff5a79]" aria-hidden="true" />
                  <span className="font-display text-sm font-bold text-[#2b2038]">{entry.name}</span>
                  {entry.priority && (
                    <span className="rounded-md border border-[#2b2038] bg-[#2ec4b6] px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                      Recommended
                    </span>
                  )}
                  {entry.author && (
                    <span className="rounded-md border border-[#2b2038] bg-[#ffd166] px-1.5 py-0.5 text-[10px] font-extrabold">
                      {entry.author}
                    </span>
                  )}
                </div>
                {entry.subtitle && (
                  <p className="text-xs font-bold text-[#2b2038]/70">{entry.subtitle}</p>
                )}
              </div>
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => void handleRegistryInstall(entry)}
                className="retro-btn font-display inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#ff5a79] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {busyKey === `reg:${entry.id}` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>Install {entry.name}</span>
              </button>
            </div>
          ))}

          {!loadingRegistry && repos.length === 0 && availableRegistryEntries.length === 0 && (
            <div className="flex flex-col justify-between gap-3 rounded-2xl border-2 border-[#2b2038]/20 bg-white p-4 sm:flex-row sm:items-center">
              <p className="text-xs font-bold text-[#2b2038]/70">
                Could not load official registry right now. Retry below or paste any custom repo link above.
              </p>
              <button
                type="button"
                onClick={() => {
                  setLoadingRegistry(true);
                  fetchRegistryIndex()
                    .then((entries) => setRegistryEntries(entries))
                    .catch((err) => toast(`Registry error: ${err instanceof Error ? err.message : String(err)}`))
                    .finally(() => setLoadingRegistry(false));
                }}
                className="retro-btn font-display inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#ffd166] px-3.5 py-2 text-xs font-bold text-[#2b2038]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry Registry</span>
              </button>
            </div>
          )}

          {repos.map((repo) => (
            <div key={repo.url} className="space-y-2.5 rounded-2xl border-2 border-[#2b2038] bg-white p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display truncate text-sm font-bold">{repo.name}</h3>
                    {repo.author && (
                      <span className="rounded-md bg-[#f5efe0] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2b2038]/75">
                        {repo.author}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px] font-bold text-[#2b2038]/50">{repo.url}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() => void handleRefreshRepo(repo.url)}
                    title="Refresh repo"
                    className="retro-btn cursor-pointer rounded-xl bg-[#fff9ee] p-1.5 text-[#2b2038]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busyKey === `ref:${repo.url}` ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={async () => {
                      if (busyKey) return;
                      setBusyKey(`rm:${repo.url}`);
                      playToySfx('pop');
                      try {
                        await removeRepo(repo.url);
                        clearApiCaches();
                        onChanged();
                        toast(`Removed ${repo.name}`);
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                    title="Remove repo"
                    className="retro-btn cursor-pointer rounded-xl bg-[#ffe5ec] p-1.5 text-[#ff5a79]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {repo.packages.map((pkg) => {
                  const instPkg = installedById.get(pkg.id);
                  const isInstalled = Boolean(instPkg);
                  const pendingUpdate = pkgUpdatesById.get(pkg.id);
                  const isBusy = busyKey === `pkg:${pkg.id}`;
                  return (
                    <div
                      key={pkg.id}
                      className="flex flex-col justify-between gap-2 rounded-xl border border-[#2b2038]/20 bg-[#fff9ee] p-2.5 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <PackageCheck
                            className={`h-4 w-4 shrink-0 ${isInstalled ? 'text-[#2ec4b6]' : 'text-[#2b2038]/40'}`}
                          />
                          <span className="font-display truncate text-xs font-bold">{pkg.name}</span>
                          <span className="rounded bg-[#2b2038] px-1.5 py-0.5 text-[10px] font-bold text-white">
                            v{instPkg ? instPkg.version : pkg.version}
                          </span>
                          {pendingUpdate && (
                            <span className="rounded bg-[#ff5a79] px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                              v{pendingUpdate.latestVersion} available
                            </span>
                          )}
                          {pkg.sourcesCount && (
                            <span className="rounded bg-[#ffd166] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2b2038]">
                              {pkg.sourcesCount} mirrors
                            </span>
                          )}
                        </div>
                        {(pkg.subtitle || pkg.description) && (
                          <p className="mt-0.5 text-[11px] font-bold text-[#2b2038]/65">
                            {pkg.subtitle || pkg.description}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={async () => {
                            await handleInstallPkg(repo.url, pkg);
                            if (updateInfo) {
                              onUpdateInfo?.({
                                ...updateInfo,
                                packages: updateInfo.packages.filter((u) => u.id !== pkg.id)
                              });
                            }
                          }}
                          className={`retro-btn font-display inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold ${
                            pendingUpdate
                              ? 'bg-[#ff5a79] text-white'
                              : isInstalled
                                ? 'bg-[#4cc9f0] text-[#2b2038]'
                                : 'bg-[#2ec4b6] text-white'
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : isInstalled ? (
                            <RefreshCw className="h-3.5 w-3.5" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          <span>{pendingUpdate ? 'Update Now' : isInstalled ? 'Reinstall' : 'Install'}</span>
                        </button>
                        {isInstalled && (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={async () => {
                              if (busyKey) return;
                              setBusyKey(`un:${pkg.id}`);
                              playToySfx('pop');
                              try {
                                await uninstallPackage(pkg.id);
                                clearApiCaches();
                                onChanged();
                                toast(`Uninstalled ${pkg.name}`);
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="retro-btn font-display inline-flex cursor-pointer items-center gap-1 rounded-xl bg-white px-2.5 py-1.5 text-xs font-bold text-[#ff5a79]"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </dialog>
  );
}
