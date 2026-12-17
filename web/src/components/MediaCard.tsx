import { useEffect, useMemo, useState } from 'react';
import { Ghost } from 'lucide-react';
import { buildCoverCandidates, playToySfx } from '../api';
import type { MediaItem } from '../types';

interface MediaCardProps {
  item: MediaItem;
  onSelect: (item: MediaItem) => void;
}

export function MediaCard({ item, onSelect }: MediaCardProps) {
  const candidates = useMemo(
    () => buildCoverCandidates(item.cover, item.coverFallbacks, item.activeSource),
    [item.cover, item.coverFallbacks, item.activeSource]
  );
  const [candIdx, setCandIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setCandIdx(0);
    setLoaded(false);
  }, [item.id, item.cover]);

  const imgSrc = candidates[candIdx];
  const cleanTitle = item.title.replace(/\s*\[Uncensored\]$/i, '').trim();
  const displayGenres = item.genres.filter((g) => !/^uncensored$/i.test(g)).slice(0, 2);

  function handleImgError() {
    setLoaded(false);
    setCandIdx((i) => i + 1);
  }

  return (
    <button
      type="button"
      onClick={() => {
        playToySfx('pop');
        onSelect(item);
      }}
      className="retro-card group relative flex w-full cursor-pointer flex-col overflow-hidden rounded-2xl bg-white text-left focus-visible:outline-2 focus-visible:outline-[#ff5a79]"
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#f5efe0]">
        {imgSrc ? (
          <img
            src={imgSrc}
            alt={cleanTitle}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            onError={handleImgError}
            className={`h-full w-full object-cover transition duration-300 group-hover:scale-[1.06] ${loaded ? 'opacity-100' : 'opacity-0'}`}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center text-[11px] font-extrabold text-[#2b2038]/45">
            <Ghost className="h-6 w-6 text-[#ff5a79]/70" aria-hidden="true" />
            <span>camera shy poster</span>
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#2b2038]/65 via-[#2b2038]/15 to-transparent" />

        <div className="absolute top-2 left-2 flex flex-wrap gap-1">
          {item.uncensored && (
            <span className="rounded-lg border border-[#2b2038] bg-[#ff5a79] px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-white uppercase shadow-sm">
              Uncut
            </span>
          )}
        </div>

        <div className="absolute top-2 right-2">
          <span className="rounded-lg border border-[#2b2038] bg-[#ffd166] px-2 py-0.5 text-[10px] font-extrabold text-[#2b2038] shadow-sm">
            {item.maxQuality}
          </span>
        </div>

        <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1">
          {item.year ? (
            <span className="rounded-md border border-[#2b2038]/20 bg-white/95 px-1.5 py-0.5 text-[10px] font-extrabold text-[#2b2038]">
              {item.year}
            </span>
          ) : (
            <span />
          )}
          {item.sources.length > 1 && (
            <span className="rounded-md border border-[#2b2038]/25 bg-[#4cc9f0]/90 px-1.5 py-0.5 text-[10px] font-extrabold text-[#2b2038] opacity-0 transition group-hover:opacity-100">
              {item.sources.length}x
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between p-3">
        <h3 className="font-display line-clamp-2 text-[13px] font-semibold leading-snug text-[#2b2038] group-hover:text-[#ff5a79] sm:text-sm">
          {cleanTitle}
        </h3>
        <p className="mt-1.5 truncate text-[11px] font-bold text-[#2b2038]/55">
          {displayGenres.length > 0 ? displayGenres.join(' · ') : (item.uncensored ? 'Uncensored' : 'Cartoon')}
        </p>
      </div>
    </button>
  );
}
