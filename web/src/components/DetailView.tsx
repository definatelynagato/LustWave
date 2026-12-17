import { useEffect, useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import { ArrowLeft, Check, Clock, Eye, Film, Loader2, Play, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { api, buildCoverCandidates, mirrorLabel, playToySfx } from '../api';
import { syncWatchedEpisode, useProxyBase } from '../extensionRuntime';
import type { Episode, MediaDetail, MediaItem } from '../types';
import { RowCarousel } from './RowCarousel';

interface DetailViewProps {
  seed: MediaItem;
  externalDetail?: MediaDetail | null;
  onBack: () => void;
  onSelectItem: (item: MediaItem) => void;
  onSearchTag: (tag: string) => void;
  onPlayEpisode: (detail: MediaDetail, episodeIndex: number) => void;
}

const WATCHED_KEY = 'lustwave.watched';
function readWatched(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(WATCHED_KEY) || '{}'); } catch { return {}; }
}
function markWatched(epId: string) {
  try {
    const map = readWatched();
    map[epId] = true;
    localStorage.setItem(WATCHED_KEY, JSON.stringify(map));
  } catch {}
  syncWatchedEpisode(epId);
}

function EpisodeThumb({ ep, fallbacks }: { ep: Episode; fallbacks: string[] }) {
  const proxyBase = useProxyBase();
  const candidates = useMemo(
    () => buildCoverCandidates(ep.thumbnail, fallbacks, ep.activeSource),
    [ep.thumbnail, ep.activeSource, fallbacks, proxyBase]
  );
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [ep.id, ep.thumbnail]);
  const src = candidates[idx];

  return (
    <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded-xl bg-[#f5efe0]">
      {src ? (
        <img
          src={src}
          alt={ep.title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setIdx((i) => i + 1)}
          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-xs font-extrabold text-[#2b2038]/50">
          EP {ep.number}
        </div>
      )}
      {src && (
        <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
          EP {ep.number}
        </span>
      )}
      <span className="absolute inset-0 flex items-center justify-center bg-[#2b2038]/40 opacity-0 transition group-hover:opacity-100">
        <Play className="h-6 w-6 fill-white text-white" />
      </span>
    </div>
  );
}

export function DetailView({ seed, externalDetail, onBack, onSelectItem, onSearchTag, onPlayEpisode }: DetailViewProps) {
  const [detail, setDetail] = useState<MediaDetail | null>(null);
  const [similar, setSimilar] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [findingMirrors, setFindingMirrors] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [candIdx, setCandIdx] = useState(0);
  const [watchedMap, setWatchedMap] = useState<Record<string, boolean>>(() => readWatched());

  const proxyBase = useProxyBase();
  const coverCandidates = useMemo(
    () =>
      buildCoverCandidates(
        detail?.cover || seed.cover,
        [...(detail?.coverFallbacks || []), ...(seed.coverFallbacks || [])],
        detail?.activeSource || seed.activeSource,
        detail?.episodes?.map((e) => e.thumbnail)
      ),
    [detail?.cover, detail?.coverFallbacks, detail?.activeSource, detail?.episodes, seed.cover, seed.coverFallbacks, seed.activeSource, proxyBase]
  );
  const coverSrc = coverCandidates[candIdx];

  useEffect(() => {
    if (externalDetail && externalDetail.id === seed.id) {
      setDetail(externalDetail);
      setCandIdx(0);
    }
  }, [externalDetail, seed.id]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFindingMirrors(false);
    setError(null);
    setDetail(null);
    setSimilar([]);
    setCandIdx(0);

    api.getDetail(seed)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        api.getSimilar(d, 14).then((r) => alive && setSimilar(r.items)).catch(() => {});
        if (d.availableSources.length <= 3) {
          setFindingMirrors(true);
          api.findMirrors(d)
            .then((res) => {
              if (!alive || !res.availableSources?.length) return;
              setDetail((cur) => (cur ? { ...cur, availableSources: res.availableSources } : cur));
            })
            .catch(() => {})
            .finally(() => alive && setFindingMirrors(false));
        }
      })
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));

    return () => { alive = false; };
  }, [seed.id, seed.activeSource]);

  async function handleSwitchMirror(sourceKey: string) {
    if (!detail || switching) return;
    setSwitching(sourceKey);
    try {
      const updated = await api.switchSource(detail, sourceKey);
      setDetail(updated);
      setCandIdx(0);
      playToySfx('coin');
      toast(`Switched to ${mirrorLabel(sourceKey)}`);
      confetti({ particleCount: 22, spread: 40, origin: { y: 0.7 } });
    } catch (e) {
      setError(`Could not switch mirror: ${e}`);
    } finally {
      setSwitching(null);
    }
  }

  function onCoverError() {
    setCandIdx((i) => i + 1);
  }

  const activeTitle = (detail?.title || seed.title).replace(/\s*\[Uncensored\]$/i, '').trim();
  const isUnc = detail?.uncensored ?? seed.uncensored;

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-6 sm:px-6">
      <button
        type="button"
        onClick={() => {
          playToySfx('pop');
          onBack();
        }}
        className="retro-btn font-display inline-flex cursor-pointer items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-bold text-[#2b2038] hover:bg-[#ffd166]"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back</span>
      </button>

      {loading ? (
        <div className="retro-panel grid gap-8 rounded-3xl bg-white p-6 md:grid-cols-[240px_1fr]">
          <div className="aspect-[3/4] animate-pulse rounded-2xl bg-[#f3ead8]" />
          <div className="space-y-4">
            <div className="h-8 w-2/3 animate-pulse rounded-xl bg-[#f3ead8]" />
            <div className="h-4 w-1/3 animate-pulse rounded-lg bg-[#f3ead8]" />
            <div className="h-28 w-full animate-pulse rounded-xl bg-[#f3ead8]" />
          </div>
        </div>
      ) : error && !detail ? (
        <div className="retro-panel rounded-3xl bg-[#ff5a79] p-8 text-center font-display text-base font-bold text-white">
          {error}
        </div>
      ) : detail && (
        <>
          <section className="retro-panel relative overflow-hidden rounded-3xl bg-white p-6 sm:p-8">
            {coverSrc && (
              <img
                src={coverSrc}
                alt=""
                aria-hidden="true"
                decoding="async"
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute inset-x-0 top-0 h-56 w-full scale-110 object-cover opacity-[0.11] blur-2xl"
              />
            )}
            <div className="relative z-10 grid items-start gap-7 md:grid-cols-[auto_minmax(0,1fr)]">
              <div className="w-fit max-w-full self-start justify-self-center overflow-hidden rounded-2xl border-2 border-[#2b2038] bg-white shadow-[0_5px_0_#2b2038] md:justify-self-start">
                {coverSrc ? (
                  <img
                    src={coverSrc}
                    alt={activeTitle}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={onCoverError}
                    className="block h-auto max-h-[360px] w-auto max-w-[250px]"
                  />
                ) : (
                  <div className="flex h-64 w-48 items-center justify-center bg-[#f5efe0] text-xs font-bold text-[#2b2038]/40">
                    No Cover
                  </div>
                )}
              </div>

              <div className="flex flex-col justify-between space-y-5">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {isUnc && (
                      <span className="rounded-lg border border-[#2b2038] bg-[#ff5a79] px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide text-white uppercase">
                        Uncensored
                      </span>
                    )}
                    {detail.year && (
                      <span className="rounded-lg border border-[#2b2038] bg-[#ffd166] px-2.5 py-0.5 text-[11px] font-extrabold text-[#2b2038]">
                        {detail.year}
                      </span>
                    )}
                    {detail.durationMins && (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-[#2b2038] bg-[#4cc9f0]/35 px-2.5 py-0.5 text-[11px] font-extrabold text-[#2b2038]">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {detail.durationMins}m / ep
                      </span>
                    )}
                    {detail.status && detail.status !== 'unknown' && (
                      <span className="rounded-lg border border-[#2b2038] bg-[#2ec4b6]/25 px-2.5 py-0.5 text-[11px] font-extrabold capitalize text-[#2b2038]">
                        {detail.status}
                      </span>
                    )}
                    {detail.studios.map((st) => (
                      <span key={st} className="rounded-lg border border-[#e0d5be] bg-[#fff9ee] px-2.5 py-0.5 text-[11px] font-extrabold text-[#2b2038]">
                        {st}
                      </span>
                    ))}
                  </div>

                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#2b2038] sm:text-4xl">
                    {activeTitle}
                  </h1>

                  {(detail.englishTitle || detail.nativeTitle) && (
                    <p className="text-xs font-bold text-[#2b2038]/60">
                      {[detail.englishTitle, detail.nativeTitle].filter((t) => t && t !== activeTitle).join(' · ')}
                    </p>
                  )}

                  {detail.description ? (
                    <p className="max-w-3xl text-sm font-semibold leading-relaxed text-[#2b2038]/80">
                      {detail.description}
                    </p>
                  ) : (
                    <p className="max-w-3xl text-sm font-semibold italic text-[#2b2038]/55">
                      No plot written yet — honestly just press play lol
                    </p>
                  )}

                  {detail.genres.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {detail.genres.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => {
                            playToySfx('pop');
                            onSearchTag(g.toLowerCase());
                          }}
                          className="cursor-pointer rounded-full border border-[#e0d5be] bg-[#fff9ee] px-3 py-1 text-xs font-bold text-[#2b2038] transition hover:border-[#2b2038] hover:bg-[#ffd166]"
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Clean Mirror Switcher & Primary Action */}
                <div className="space-y-3 rounded-2xl border-2 border-[#e6dcc8] bg-[#fff9ee] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-display flex items-center gap-2 text-xs font-bold text-[#2b2038]">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-[#ff5a79]" aria-hidden="true" />
                      <span>Switch Source Mirror</span>
                      {findingMirrors && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2b2038]/60">
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          Finding mirrors...
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-bold text-[#2b2038]/60">
                      Active: <strong className="text-[#2b2038]">{mirrorLabel(detail.activeSource)}</strong>
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {detail.availableSources.map((src) => {
                      const active = src.source === detail.activeSource;
                      const busy = switching === src.source;
                      return (
                        <button
                          key={src.source}
                          type="button"
                          disabled={Boolean(switching)}
                          onClick={() => handleSwitchMirror(src.source)}
                          className={`retro-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold ${
                            active ? 'bg-[#ffd166] text-[#2b2038]' : 'bg-white text-[#2b2038]'
                          }`}
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : active ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : null}
                          <span>{src.name}</span>
                          {src.maxQuality && (
                            <span className="rounded-md bg-[#2b2038] px-1.5 py-0.5 text-[10px] text-white">
                              {src.maxQuality}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {detail.episodes.length > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          playToySfx('coin');
                          const first = detail.episodes[0];
                          if (first) {
                            markWatched(first.id);
                            setWatchedMap((m) => ({ ...m, [first.id]: true }));
                          }
                          onPlayEpisode(detail, 0);
                        }}
                        className="retro-btn font-display inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-[#ff5a79] px-6 py-3 text-sm font-bold text-white hover:brightness-105"
                      >
                        <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                        <span>Play Episode {detail.episodes[0].number}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Episodes Grid */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Film className="h-5 w-5 text-[#ff5a79]" aria-hidden="true" />
                <h2 className="font-display text-xl font-bold tracking-tight text-[#2b2038]">
                  Episodes ({detail.episodes.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => detail.activeSource && handleSwitchMirror(detail.activeSource)}
                className="retro-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-[#2b2038]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${switching ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {detail.episodes.map((ep: Episode, idx: number) => {
                const seen = Boolean(watchedMap[ep.id]);
                return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => {
                    playToySfx('coin');
                    markWatched(ep.id);
                    setWatchedMap((m) => ({ ...m, [ep.id]: true }));
                    onPlayEpisode(detail, idx);
                  }}
                  className="retro-card group relative flex cursor-pointer items-center gap-3 overflow-hidden rounded-2xl bg-white p-2.5 text-left"
                >
                  <EpisodeThumb ep={ep} fallbacks={coverCandidates} />
                  <div className="min-w-0 flex-1">
                    <p className="font-display truncate text-sm font-bold text-[#2b2038] group-hover:text-[#ff5a79]">
                      {ep.title}
                    </p>
                    <div className="mt-1 flex items-center gap-1.5">
                      <span className="truncate text-[11px] font-bold text-[#2b2038]/55">
                        Episode {ep.number}
                      </span>
                      {seen && (
                        <span className="inline-flex items-center gap-0.5 rounded-md border border-[#2b2038]/25 bg-[#2ec4b6]/20 px-1.5 py-0.5 text-[10px] font-extrabold text-[#2b2038]">
                          <Eye className="h-2.5 w-2.5 text-[#2ec4b6]" aria-hidden="true" />
                          Watched
                        </span>
                      )}
                    </div>
                  </div>
                </button>
                );
              })}
            </div>
          </section>

          {similar.length > 0 && (
            <RowCarousel
              title="More Like This"
              subtitle="Matched by genres, studio and style"
              items={similar}
              onSelect={onSelectItem}
            />
          )}
        </>
      )}
    </div>
  );
}
