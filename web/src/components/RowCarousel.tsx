import { useRef } from 'react';
import { ChevronLeft, ChevronRight, Crown, Flame, Layers, Loader2, Plus, Sparkles, Zap } from 'lucide-react';
import { playToySfx } from '../api';
import type { MediaItem } from '../types';
import { MediaCard } from './MediaCard';

interface RowCarouselProps {
  title: string;
  items: MediaItem[];
  onSelect: (item: MediaItem) => void;
  subtitle?: string;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}

function getSectionMeta(title: string) {
  const low = title.toLowerCase();
  if (low.includes('4k')) return { icon: Crown, badgeBg: 'bg-[#4cc9f0]' };
  if (low.includes('uncensor') || low.includes('uncut')) return { icon: Flame, badgeBg: 'bg-[#ff5a79] text-white' };
  if (low.includes('recommend') || low.includes('pick')) return { icon: Sparkles, badgeBg: 'bg-[#ffd166]' };
  if (low.includes('fresh') || low.includes('latest') || low.includes('new')) return { icon: Zap, badgeBg: 'bg-[#2ec4b6] text-white' };
  return { icon: Layers, badgeBg: 'bg-[#ffd166]' };
}

export function RowCarousel({
  title,
  items,
  onSelect,
  subtitle,
  hasMore = false,
  loadingMore = false,
  onLoadMore
}: RowCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  if (!items.length) return null;

  const { icon: BadgeIcon, badgeBg } = getSectionMeta(title);

  function checkRightEdge(el: HTMLDivElement) {
    if (!onLoadMore || !hasMore || loadingMore) return;
    if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 260) {
      onLoadMore();
    }
  }

  function scrollBy(dir: -1 | 1) {
    const el = scrollerRef.current;
    if (!el) return;
    playToySfx('pop');
    el.scrollBy({ left: dir * Math.max(300, el.clientWidth * 0.78), behavior: 'smooth' });
    if (dir === 1) {
      window.setTimeout(() => checkRightEdge(el), 350);
    }
  }

  return (
    <section className="space-y-3.5">
      <div className="flex items-end justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-2 border-[#2b2038] shadow-[0_2px_0_#2b2038] ${badgeBg}`}>
            <BadgeIcon className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-xl font-bold tracking-tight text-[#2b2038] sm:text-2xl">
                {title}
              </h2>
              <span className="rounded-full border border-[#dfd3bb] bg-white px-2 py-0.5 text-[10px] font-extrabold text-[#2b2038]/65">
                {items.length}
              </span>
            </div>
            {subtitle && (
              <p className="text-xs font-bold text-[#2b2038]/60">{subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => scrollBy(-1)}
            aria-label={`Scroll ${title} left`}
            className="retro-btn cursor-pointer rounded-xl bg-white p-2 text-[#2b2038] hover:bg-[#ffd166]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollBy(1)}
            aria-label={`Scroll ${title} right`}
            className="retro-btn cursor-pointer rounded-xl bg-white p-2 text-[#2b2038] hover:bg-[#ffd166]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        ref={scrollerRef}
        onScroll={(e) => checkRightEdge(e.currentTarget)}
        className="row-fade-scroller flex snap-x snap-mandatory gap-4 overflow-x-auto px-0.5 pt-1 pb-3 no-scrollbar"
      >
        {items.map((it) => (
          <div key={it.id} className="w-36 shrink-0 snap-start sm:w-44 md:w-48">
            <MediaCard item={it} onSelect={onSelect} />
          </div>
        ))}

        {onLoadMore && hasMore && (
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="retro-card flex aspect-[3/4] w-36 shrink-0 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl bg-[#fff3c4]/75 text-center font-display text-xs font-bold text-[#2b2038] sm:w-44 md:w-48"
          >
            {loadingMore ? (
              <>
                <Loader2 className="h-6 w-6 animate-spin text-[#ff5a79]" />
                <span>Loading more...</span>
              </>
            ) : (
              <>
                <span className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#2b2038] bg-white">
                  <Plus className="h-5 w-5 text-[#ff5a79]" />
                </span>
                <span>Load More</span>
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
}
