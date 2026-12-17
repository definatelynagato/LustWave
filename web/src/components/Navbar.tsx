import { useEffect, useRef, useState, type FormEvent } from 'react';
import confetti from 'canvas-confetti';
import {
  Crown,
  Dices,
  Flame,
  Home,
  Lock,
  Moon,
  PartyPopper,
  Search,
  Smile,
  Sparkles,
  Store,
  Sun,
  X
} from 'lucide-react';
import { toast } from 'sonner';
import { playToySfx } from '../api';

export type NavTab = 'home' | 'uncensored' | 'top4k' | 'search';

interface NavbarProps {
  activeTab: NavTab;
  query: string;
  partyMode: boolean;
  missingSources?: boolean;
  updatesCount?: number;
  onNavigate: (tab: NavTab) => void;
  onSearch: (q: string) => void;
  onLockGate: () => void;
  onSurprise: () => void;
  onOpenStore: () => void;
}

const NAV_TABS: Array<{ id: NavTab; label: string; icon: typeof Home; activeCls: string }> = [
  { id: 'home', label: 'Discover', icon: Home, activeCls: 'bg-[#ffd166] text-[#2b2038]' },
  { id: 'uncensored', label: 'Uncensored', icon: Flame, activeCls: 'bg-[#ff5a79] text-white' },
  { id: 'top4k', label: '4K Picks', icon: Sparkles, activeCls: 'bg-[#4cc9f0] text-[#2b2038]' }
];

const QUICK_TAGS = ['uncensored', 'fantasy', 'harem', 'romance', '3d'];

const PLACEHOLDERS = [
  'Search titles, genres, year...',
  'Try typing "barrel roll" or "australia"...',
  'Press / anytime to jump here!',
  'Type "mom" if someone walks in lol'
];

const LOGO_QUIPS: Record<number, string> = {
  1: 'meow? why u poking the cat',
  3: 'Hey stop poking the logo',
  5: 'Seriously why keep clicking it',
  8: 'MEOW OVERDRIVE!! confetti unlocked!',
  12: 'psst... try ↑ ↑ ↓ ↓ ← → ← → B A on your keyboard',
  20: '20 clicks?? bro go watch something already lmao'
};

export function Navbar({
  activeTab,
  query,
  partyMode,
  missingSources = false,
  updatesCount = 0,
  onNavigate,
  onSearch,
  onLockGate,
  onSurprise,
  onOpenStore
}: NavbarProps) {
  const [draft, setDraft] = useState(query);
  const [logoClicks, setLogoClicks] = useState(0);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('lustwave.theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [phIdx, setPhIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const mode = darkMode ? 'dark' : 'light';
    document.documentElement.dataset.theme = mode;
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', mode);
    try {
      localStorage.setItem('lustwave.theme', mode);
    } catch {}
  }, [darkMode]);

  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key === 'lustwave.theme' && (e.newValue === 'dark' || e.newValue === 'light')) {
        setDarkMode(e.newValue === 'dark');
      }
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    setDraft(query);
  }, [query]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPhIdx((i) => (i + 1) % PLACEHOLDERS.length);
    }, 6500);
    return () => window.clearInterval(id);
  }, []);

  // Press `/` anywhere outside inputs to focus search cleanly
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) {
      onNavigate('home');
      return;
    }
    playToySfx('pop');
    onSearch(cleaned);
  }

  function applyTag(tag: string) {
    playToySfx('coin');
    setDraft(tag);
    onSearch(tag);
  }

  function clickLogo() {
    const next = logoClicks + 1;
    setLogoClicks(next);
    playToySfx(next === 8 || next === 20 ? 'fanfare' : 'pop');
    if (LOGO_QUIPS[next]) {
      toast(LOGO_QUIPS[next], {
        icon: next >= 8 ? <PartyPopper className="h-4 w-4 text-[#ff5a79]" /> : <Smile className="h-4 w-4 text-[#2b2038]" />
      });
      if (next === 8 || next === 20) {
        confetti({ particleCount: 90, spread: 85, origin: { x: 0.15, y: 0.15 } });
      }
    }
    setDraft('');
    onNavigate('home');
  }

  function toggleNightMode() {
    const next = !darkMode;
    setDarkMode(next);
    playToySfx(next ? 'pop' : 'coin');
    if (next) {
      toast('Night mode on! Cozier on sleepy eyeballs', { icon: <Moon className="h-4 w-4 text-[#9b5de5]" /> });
    } else {
      toast('Day mode on! Back to sunny pastel arcade', { icon: <Sun className="h-4 w-4 text-[#ffd166]" /> });
    }
  }

  return (
    <header className="sticky top-0 z-40 border-b-2 border-[#2b2038] bg-[#fff3d6]/95 backdrop-blur-md">
      <div className="scroll-progress-bar h-1 w-full bg-gradient-to-r from-[#ff5a79] via-[#ffd166] to-[#4cc9f0]" />

      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2.5 px-4 py-2.5 sm:px-6">
        <button
          type="button"
          onClick={clickLogo}
          className={`retro-btn flex cursor-pointer items-center gap-2 rounded-2xl px-3 py-1 text-left ${
            partyMode ? 'bg-[#ffd166]' : 'bg-white'
          }`}
        >
          <img
            src="/logo.svg"
            alt="LustWave"
            className="h-8 w-8 shrink-0 transition-transform duration-200 hover:rotate-[-6deg]"
          />
          <span className="font-display text-base font-bold tracking-tight text-[#2b2038]">
            LustWave
          </span>
          {partyMode && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#2b2038] bg-[#ff5a79] px-1.5 py-0.5 text-[10px] font-extrabold text-white">
              <Crown className="h-3 w-3" aria-hidden="true" />
              VIP
            </span>
          )}
        </button>

        <nav className="hidden items-center gap-1.5 md:flex" aria-label="Primary">
          {NAV_TABS.map(({ id, label, icon: Icon, activeCls }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  playToySfx('pop');
                  onNavigate(id);
                }}
                className={`retro-btn font-display flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold ${
                  active ? activeCls : 'bg-white text-[#2b2038]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <form onSubmit={submit} className="relative ml-auto flex w-full items-center sm:w-64 lg:w-80">
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#2b2038]/55" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={PLACEHOLDERS[phIdx]}
            aria-label="Search archive"
            className="w-full rounded-xl border-2 border-[#2b2038] bg-white py-1.5 pr-16 pl-9 text-sm font-bold text-[#2b2038] placeholder:text-[#2b2038]/40 focus:outline-none focus:ring-2 focus:ring-[#4cc9f0]"
          />
          {!draft && (
            <kbd className="pointer-events-none absolute right-12 hidden rounded border border-[#dfd3bb] bg-[#fff9ee] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2b2038]/55 sm:inline-block">
              /
            </kbd>
          )}
          {draft && (
            <button
              type="button"
              onClick={() => setDraft('')}
              aria-label="Clear search"
              className="absolute right-12 cursor-pointer rounded p-1 text-[#2b2038]/50 hover:text-[#ff5a79]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="submit"
            className="absolute right-1.5 cursor-pointer rounded-lg border border-[#2b2038] bg-[#ff5a79] px-2.5 py-0.5 font-display text-xs font-bold text-white hover:brightness-105"
          >
            Go
          </button>
        </form>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onSurprise}
            title="Roll random cartoon"
            className="retro-btn font-display hidden cursor-pointer items-center gap-1 rounded-xl bg-[#2ec4b6] px-2.5 py-1.5 text-xs font-bold text-white sm:inline-flex"
          >
            <Dices className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Surprise</span>
          </button>

          <button
            type="button"
            onClick={onOpenStore}
            title={updatesCount > 0 ? `${updatesCount} update${updatesCount === 1 ? '' : 's'} available` : 'Open Source Repository Store'}
            className="retro-btn font-display relative inline-flex cursor-pointer items-center gap-1 rounded-xl bg-[#4cc9f0] px-2.5 py-1.5 text-xs font-bold text-[#2b2038]"
          >
            <Store className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Store</span>
            {updatesCount > 0 ? (
              <span className="rounded-full border border-[#2b2038] bg-[#ff5a79] px-1.5 text-[10px] font-extrabold text-white">
                {updatesCount}
              </span>
            ) : (
              missingSources && (
                <span className="h-2 w-2 rounded-full border border-[#2b2038] bg-[#ff5a79]" aria-hidden="true" />
              )
            )}
          </button>

          <button
            type="button"
            onClick={toggleNightMode}
            title={darkMode ? 'Switch to day mode' : 'Switch to night mode'}
            aria-label={darkMode ? 'Switch to day mode' : 'Switch to night mode'}
            className={`retro-btn cursor-pointer rounded-xl p-1.5 ${
              darkMode ? 'bg-[#ffd166] text-[#2b2038]' : 'bg-white text-[#2b2038]'
            }`}
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onLockGate}
            title="Lock 18+ gate"
            className="retro-btn hidden cursor-pointer items-center gap-1 rounded-xl bg-white px-2.5 py-1.5 text-xs font-extrabold text-[#2b2038] sm:inline-flex"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Mobile Nav + Quick Tags */}
      <div className="border-t border-[#e6dcc8] bg-[#fff9ee]/90 px-4 py-1.5 sm:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5 md:hidden">
            {NAV_TABS.map(({ id, label, icon: Icon, activeCls }) => (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#2b2038] px-2.5 py-0.5 font-display text-xs font-bold ${
                  activeTab === id ? activeCls : 'bg-white text-[#2b2038]'
                }`}
              >
                <Icon className="h-3 w-3" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-extrabold text-[#2b2038]/55">Quick:</span>
            {QUICK_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => applyTag(tag)}
                className="shrink-0 cursor-pointer rounded-full border border-[#e0d5be] bg-white px-2.5 py-0.5 text-[11px] font-bold capitalize text-[#2b2038] transition hover:border-[#2b2038] hover:bg-[#ffd166]"
              >
                {tag}
              </button>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}
