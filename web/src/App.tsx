import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  ArrowUp,
  BedDouble,
  BookOpen,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crown,
  Dices,
  Download,
  Droplets,
  FileSpreadsheet,
  Gamepad2,
  Headphones,
  Loader2,
  Mail,
  Moon,
  PartyPopper,
  Pause,
  Play,
  Plus,
  Radio,
  ShieldAlert,
  Smile,
  Sparkles,
  Store,
  Terminal,
  Trees
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import {
  api,
  clearApiCaches,
  getInstantCachedHome,
  mirrorLabel,
  playToySfx,
  proxyImageFallback
} from './api';
import {
  addOrRefreshRepo,
  checkForUpdates,
  fetchRegistryIndex,
  installPackageFromRepo,
  installRecommendedRepo,
  useExtensions,
  type RegistryRepoEntry,
  type UpdateCheckResult
} from './extensionRuntime';
import { DownloadWidget } from './components/DownloadWidget';
import { AgeGate } from './components/AgeGate';
import { DetailView } from './components/DetailView';
import { MediaCard } from './components/MediaCard';
import { Navbar, type NavTab } from './components/Navbar';
import { RowCarousel } from './components/RowCarousel';
import { StoreModal } from './components/StoreModal';
import type { HomeResponse, HomeSection, MediaDetail, MediaItem, SearchResponse } from './types';

const VideoPlayer = lazy(() => import('./components/VideoPlayer'));

const GATE_KEY = 'lustwave.ageVerified';
const SEED_PREFIX = 'lustwave.seed.';

function saveSeed(item: MediaItem) {
  try { sessionStorage.setItem(`${SEED_PREFIX}${item.id}`, JSON.stringify(item)); } catch {}
}
function loadSeed(id: string): MediaItem | null {
  try {
    const raw = sessionStorage.getItem(`${SEED_PREFIX}${id}`);
    return raw ? (JSON.parse(raw) as MediaItem) : null;
  } catch {
    return null;
  }
}

function readInitialRoute(): { tab: NavTab; query: string; item: MediaItem | null } {
  if (typeof window === 'undefined') return { tab: 'home', query: '', item: null };
  const h = window.location.hash || '';
  if (h.startsWith('#/title/')) {
    const id = decodeURIComponent(h.slice('#/title/'.length).split('?')[0] || '');
    const saved = id ? loadSeed(id) : null;
    if (saved) return { tab: 'home', query: '', item: saved };
  }
  if (h.startsWith('#/search')) {
    const q = new URLSearchParams(h.split('?')[1] || '').get('q') || '';
    if (q) return { tab: 'search', query: q, item: null };
  }
  if (h.startsWith('#/uncensored')) return { tab: 'uncensored', query: '', item: null };
  if (h.startsWith('#/top4k')) return { tab: 'top4k', query: '', item: null };
  return { tab: 'home', query: '', item: null };
}
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
const PAL_MOODS = ['(づ｡◕‿‿◕｡)づ', '(ﾉ◕ヮ◕)ﾉ', '(⌐■_■)', 'ʕ •ᴥ•ʔ', '(っ˘ڡ˘ς)', '(╯°□°)╯'];
const PAL_LINES = [
  { text: 'Drink some water rn bro', icon: <Droplets className="h-3.5 w-3.5 text-[#4cc9f0]" /> },
  { text: 'Late-night just-one-episode club', icon: <Moon className="h-3.5 w-3.5 text-[#9b5de5]" /> },
  { text: 'Double check headphones are plugged in lol', icon: <Headphones className="h-3.5 w-3.5 text-[#ff5a79]" /> },
  { text: 'Panic hotkey: Alt+M opens fake homework', icon: <BookOpen className="h-3.5 w-3.5 text-[#2ec4b6]" /> },
  { text: 'Try typing "australia" or "hacker" in search', icon: <Gamepad2 className="h-3.5 w-3.5 text-[#2b2038]" /> },
  { text: 'Type / anytime to jump straight to search', icon: <Compass className="h-3.5 w-3.5 text-[#ff5a79]" /> }
];

interface FeedState {
  items: MediaItem[];
  page: number;
  loading: boolean;
  hasMore: boolean;
}

export function App() {
  const initialRoute = useMemo(() => readInitialRoute(), []);
  const [verified, setVerified] = useState<boolean>(() => sessionStorage.getItem(GATE_KEY) === '1');
  const extSnap = useExtensions();
  const [storeOpen, setStoreOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [registryEntries, setRegistryEntries] = useState<RegistryRepoEntry[]>([]);
  const [loadingRegistry, setLoadingRegistry] = useState(false);
  const [quickRepoUrl, setQuickRepoUrl] = useState('');
  const [installingRepo, setInstallingRepo] = useState(false);
  const [reloadHomeKey, setReloadHomeKey] = useState(0);

  const [tab, setTab] = useState<NavTab>(initialRoute.tab);
  const [homeData, setHomeData] = useState<HomeResponse | null>(() => getInstantCachedHome());
  const [sections, setSections] = useState<HomeSection[]>(() => getInstantCachedHome()?.sections || []);
  const [loadingHome, setLoadingHome] = useState(() => !getInstantCachedHome());

  // Horizontal carousel load-more state per section
  const [secPages, setSecPages] = useState<Record<string, { page: number; loading: boolean; hasMore: boolean }>>({});

  // Unlimited vertical feeds (Discover Explore, Uncensored, 4K Picks)
  const [feeds, setFeeds] = useState<Record<'all' | 'uncensored' | 'top4k', FeedState>>({
    all: { items: [], page: 1, loading: false, hasMore: true },
    uncensored: { items: [], page: 1, loading: false, hasMore: true },
    top4k: { items: [], page: 1, loading: false, hasMore: true }
  });

  const [query, setQuery] = useState(initialRoute.query);
  const [searchRes, setSearchRes] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  const [hasMoreSearch, setHasMoreSearch] = useState(true);
  const [activeMirrorFilter, setActiveMirrorFilter] = useState<string | null>(null);

  const [selectedItem, setSelectedItem] = useState<MediaItem | null>(initialRoute.item);
  const [syncedDetail, setSyncedDetail] = useState<MediaDetail | null>(null);
  const [playerState, setPlayerState] = useState<{ detail: MediaDetail; episodeIndex: number } | null>(null);
  const [switchingPlayerMirror, setSwitchingPlayerMirror] = useState<string | null>(null);

  const [partyMode, setPartyMode] = useState(false);
  const [barrelRoll, setBarrelRoll] = useState(false);
  const [flipWorld, setFlipWorld] = useState(false);
  const [hackerTint, setHackerTint] = useState(false);
  const [studyCamo, setStudyCamo] = useState(false);
  const [studyTab, setStudyTab] = useState<'notes' | 'budget' | 'inbox'>('notes');
  const [grassCount, setGrassCount] = useState(0);
  const [palIdx, setPalIdx] = useState(0);
  const [showTop, setShowTop] = useState(false);
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroAutoPlay, setHeroAutoPlay] = useState(
    () => typeof window === 'undefined' || !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [heroPaused, setHeroPaused] = useState(false);
  const konamiIdxRef = useRef(0);
  const bottomSentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 650);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  function acceptGate() {
    sessionStorage.setItem(GATE_KEY, '1');
    setVerified(true);
  }

  function lockGate() {
    sessionStorage.removeItem(GATE_KEY);
    setVerified(false);
  }

  // Sync browser Back / Forward buttons cleanly across Player, Detail, Search, and Tabs
  useEffect(() => {
    function onPopState() {
      if (playerState) {
        setPlayerState(null);
        return;
      }
      const route = readInitialRoute();
      setSelectedItem(route.item);
      setSyncedDetail(null);
      setTab(route.tab);
      setQuery(route.query);
      if (route.tab === 'search' && route.query) {
        void runSearch(route.query, true);
      }
      window.scrollTo({ top: 0 });
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [playerState]);

  // Restore initial search URL on reload (#/search?q=...)
  useEffect(() => {
    if (extSnap.hasInstalled && initialRoute.tab === 'search' && initialRoute.query) {
      void runSearch(initialRoute.query, true);
    }
  }, [extSnap.hasInstalled]);

  // Lazy background check for app release & extension updates + dynamic priority registry entry
  useEffect(() => {
    if (!extSnap.ready) return;
    let alive = true;
    if (!extSnap.hasInstalled && registryEntries.length === 0) {
      setLoadingRegistry(true);
      fetchRegistryIndex()
        .then((entries) => {
          if (alive) setRegistryEntries(entries);
        })
        .catch(() => {})
        .finally(() => {
          if (alive) setLoadingRegistry(false);
        });
    }
    const t = window.setTimeout(() => {
      checkForUpdates()
        .then((res) => {
          if (alive) setUpdateInfo(res);
        })
        .catch(() => {});
    }, 1000);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [extSnap.ready, extSnap.hasInstalled]);

  // Prefetch home immediately with 0ms SWR cache when an extension is installed
  useEffect(() => {
    if (!extSnap.hasInstalled) {
      setHomeData(null);
      setSections([]);
      setLoadingHome(false);
      return;
    }

    let alive = true;
    const cached = getInstantCachedHome();
    if (cached) {
      setHomeData(cached);
      setSections(cached.sections || []);
      setFeeds({
        all: { items: cached.latest || [], page: 1, loading: false, hasMore: true },
        uncensored: { items: cached.uncensoredRecommended || [], page: 1, loading: false, hasMore: true },
        top4k: { items: cached.top4k || [], page: 1, loading: false, hasMore: true }
      });
      setLoadingHome(false);
    } else {
      setLoadingHome(true);
    }

    api.getHome(true)
      .then((d) => {
        if (!alive) return;
        setHomeData(d);
        setSections(d.sections || []);
        setFeeds({
          all: { items: d.latest || [], page: 1, loading: false, hasMore: true },
          uncensored: { items: d.uncensoredRecommended || [], page: 1, loading: false, hasMore: true },
          top4k: { items: d.top4k || [], page: 1, loading: false, hasMore: true }
        });
      })
      .catch(() => {})
      .finally(() => alive && setLoadingHome(false));
    return () => { alive = false; };
  }, [extSnap.hasInstalled, reloadHomeKey]);

  const priorityRegistryEntry = useMemo(
    () => registryEntries.find((e) => e.priority) || registryEntries[0] || null,
    [registryEntries]
  );

  async function handleOneTapPriority() {
    if (installingRepo) return;
    setInstallingRepo(true);
    playToySfx('pop');
    try {
      const pkg = await installRecommendedRepo(priorityRegistryEntry?.url);
      clearApiCaches();
      playToySfx('fanfare');
      confetti({ particleCount: 90, spread: 80, origin: { y: 0.6 } });
      toast(
        `${pkg.name} installed!${pkg.sourcesCount ? ` Loading all ${pkg.sourcesCount} mirrors...` : ''}`
      );
      setReloadHomeKey((k) => k + 1);
    } catch (e) {
      toast(`Failed to install repository: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setInstallingRepo(false);
    }
  }

  async function handleQuickCustomRepo(e: React.FormEvent) {
    e.preventDefault();
    const u = quickRepoUrl.trim();
    if (!u || installingRepo) return;
    setInstallingRepo(true);
    playToySfx('pop');
    try {
      const repo = await addOrRefreshRepo(u);
      if (repo.packages.length === 1) {
        await installPackageFromRepo(u, repo.packages[0]);
        clearApiCaches();
        playToySfx('fanfare');
        toast(`Installed ${repo.packages[0].name}!`);
        setQuickRepoUrl('');
        setReloadHomeKey((k) => k + 1);
      } else {
        setQuickRepoUrl('');
        setStoreOpen(true);
        toast(`Added ${repo.name} — pick a package to install`);
      }
    } catch (err) {
      toast(`Invalid repo URL: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setInstallingRepo(false);
    }
  }

  // Keyboard easter eggs: Konami code + Alt+M instant study worksheet + Escape
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && studyCamo) {
        setStudyCamo(false);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setStudyCamo((v) => !v);
        return;
      }
      const expected = KONAMI[konamiIdxRef.current];
      if (e.key.toLowerCase() === expected.toLowerCase()) {
        konamiIdxRef.current += 1;
        if (konamiIdxRef.current === KONAMI.length) {
          konamiIdxRef.current = 0;
          setPartyMode(true);
          playToySfx('fanfare');
          confetti({ particleCount: 120, spread: 100, origin: { y: 0.55 } });
          toast('Cheat code unlocked! Gold crown equipped.', {
            icon: <Crown className="h-4 w-4 text-[#ffd166]" />
          });
        }
      } else {
        konamiIdxRef.current = 0;
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  async function loadMoreSection(secId: string) {
    const cur = secPages[secId] || { page: 1, loading: false, hasMore: true };
    if (cur.loading || !cur.hasMore) return;
    const nextPage = cur.page + 1;
    setSecPages((p) => ({ ...p, [secId]: { ...cur, loading: true } }));
    try {
      const res = await api.browse(secId, nextPage);
      let added = 0;
      setSections((prev) =>
        prev.map((sec) => {
          if (sec.id !== secId) return sec;
          const seen = new Set(sec.items.map((x) => x.id));
          const fresh = res.items.filter((x) => !seen.has(x.id));
          added = fresh.length;
          return { ...sec, items: [...sec.items, ...fresh] };
        })
      );
      setSecPages((p) => ({
        ...p,
        [secId]: { page: nextPage, loading: false, hasMore: added > 0 }
      }));
    } catch {
      setSecPages((p) => ({ ...p, [secId]: { ...cur, loading: false } }));
    }
  }

  async function loadMoreFeed(kind: 'all' | 'uncensored' | 'top4k') {
    const cur = feeds[kind];
    if (cur.loading || !cur.hasMore) return;
    const nextPage = cur.page + 1;
    setFeeds((f) => ({ ...f, [kind]: { ...cur, loading: true } }));
    try {
      const res = await api.browse(kind, nextPage);
      setFeeds((f) => {
        const latestCur = f[kind];
        const seen = new Set(latestCur.items.map((x) => x.id));
        const fresh = res.items.filter((x) => !seen.has(x.id));
        return {
          ...f,
          [kind]: {
            items: [...latestCur.items, ...fresh],
            page: nextPage,
            loading: false,
            hasMore: fresh.length > 0
          }
        };
      });
    } catch {
      setFeeds((f) => ({ ...f, [kind]: { ...f[kind], loading: false } }));
    }
  }

  async function loadMoreSearch() {
    if (!searchRes || loadingMoreSearch || !hasMoreSearch) return;
    const nextPage = (searchRes.page || 1) + 1;
    setLoadingMoreSearch(true);
    try {
      const more = await api.search(query, nextPage);
      const seen = new Set(searchRes.items.map((x) => x.id));
      const fresh = more.items.filter((x) => !seen.has(x.id));
      setSearchRes({
        ...more,
        page: nextPage,
        items: [...searchRes.items, ...fresh]
      });
      if (!fresh.length) setHasMoreSearch(false);
    } finally {
      setLoadingMoreSearch(false);
    }
  }

  // Unlimited vertical infinite scroll IntersectionObserver for Discover / Uncensored / 4K / Search
  useEffect(() => {
    if (!verified || selectedItem || loadingHome) return;
    const el = bottomSentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        if (tab === 'home') loadMoreFeed('all');
        else if (tab === 'uncensored') loadMoreFeed('uncensored');
        else if (tab === 'top4k') loadMoreFeed('top4k');
        else if (tab === 'search') loadMoreSearch();
      },
      { rootMargin: '600px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  });

  async function runSearch(q: string, skipPush = false) {
    const low = q.trim().toLowerCase();
    if (low === 'barrel roll' || low === 'do a barrel roll') {
      playToySfx('fanfare');
      setBarrelRoll(true);
      toast('Doing a barrel roll!', { icon: <Gamepad2 className="h-4 w-4 text-[#ff5a79]" /> });
      window.setTimeout(() => setBarrelRoll(false), 900);
    } else if (low === 'australia' || low === 'flip' || low === 'upside down') {
      playToySfx('bonk');
      setFlipWorld(true);
      toast("G'day mate! Gravity returns in 4 seconds...", { icon: <Compass className="h-4 w-4 text-[#4cc9f0]" /> });
      window.setTimeout(() => setFlipWorld(false), 4000);
    } else if (low === 'hacker' || low === 'matrix' || low === 'mr robot') {
      playToySfx('coin');
      setHackerTint((h) => {
        const next = !h;
        toast(next ? 'Hacker vision ON. Nobody suspects a thing.' : 'Normal eyeballs restored.', {
          icon: <Terminal className="h-4 w-4 text-[#2ec4b6]" />
        });
        return next;
      });
    } else if (low === 'fbi' || low === 'nsa') {
      playToySfx('bonk');
      toast('FBI webcam guy says: solid pick, carry on citizen.', { icon: <ShieldAlert className="h-4 w-4 text-[#ff5a79]" /> });
    } else if (low === 'rick' || low === 'never gonna') {
      playToySfx('coin');
      toast('Never gonna buffer up, never gonna 403 u down', { icon: <Radio className="h-4 w-4 text-[#4cc9f0]" /> });
    } else if (low === 'bocchi' || low === 'lonely' || low === 'alone') {
      playToySfx('pop');
      toast('same bro. pick a cozy cartoon and grab snacks', { icon: <Smile className="h-4 w-4 text-[#ff5a79]" /> });
    } else if (low === 'grass' || low === 'touch grass') {
      playToySfx('bonk');
      toast('Error 404: Lawn texture failed to load inside bedroom.', { icon: <Trees className="h-4 w-4 text-[#2ec4b6]" /> });
    } else if (low === 'mom' || low === 'dad' || low === 'boss' || low === 'homework' || low === 'teacher') {
      setStudyCamo(true);
      toast('Emergency study worksheet opened!', { icon: <BookOpen className="h-4 w-4 text-[#2b2038]" /> });
      return;
    } else if (low === '420' || low === '69') {
      playToySfx('coin');
      toast('nice. very mature search query.', { icon: <Sparkles className="h-4 w-4 text-[#ff5a79]" /> });
    } else if (low === 'sleep' || low === 'bedtime') {
      const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      toast(`Bro it is literally ${now}, go to sleep tomorrow exists`, { icon: <BedDouble className="h-4 w-4 text-[#9b5de5]" /> });
    } else if (low === 'party' || low === 'confetti') {
      playToySfx('fanfare');
      confetti({ particleCount: 95, spread: 90, origin: { y: 0.5 } });
      toast('Confetti launched!', { icon: <PartyPopper className="h-4 w-4 text-[#ff5a79]" /> });
    } else if (low === 'konami') {
      toast('Press Up Up Down Down Left Right Left Right B A', {
        icon: <Gamepad2 className="h-4 w-4 text-[#2b2038]" />
      });
    }

    if (!skipPush) {
      window.history.pushState({ tab: 'search', query: q }, '', `#/search?q=${encodeURIComponent(q)}`);
    }
    setQuery(q);
    setTab('search');
    setSelectedItem(null);
    setSyncedDetail(null);
    setActiveMirrorFilter(null);
    setHasMoreSearch(true);
    setSearching(true);
    try {
      const res = await api.search(q, 1);
      setSearchRes(res);
      setHasMoreSearch(res.items.length >= 4);
    } finally {
      setSearching(false);
    }
  }

  function openItem(item: MediaItem) {
    saveSeed(item);
    window.history.pushState({ id: item.id }, '', `#/title/${encodeURIComponent(item.id)}`);
    setSyncedDetail(null);
    setSelectedItem(item);
    window.scrollTo({ top: 0 });
  }

  function handleSurpriseMe() {
    const pool = [
      ...(homeData?.recommended || []),
      ...(homeData?.uncensoredRecommended || []),
      ...(homeData?.top4k || [])
    ];
    if (!pool.length) {
      toast('Still loading the catalog!');
      return;
    }
    playToySfx('fanfare');
    const pick = pool[Math.floor(Math.random() * pool.length)];
    confetti({ particleCount: 35, spread: 55, origin: { y: 0.35 } });
    openItem(pick);
  }

  function handleNavigate(next: NavTab) {
    setSelectedItem(null);
    setSyncedDetail(null);
    if (next !== 'search') setQuery('');
    setTab(next);
    const hash = next === 'home' ? '#/discover' : `#/${next}`;
    window.history.pushState({ tab: next }, '', hash);
    window.scrollTo({ top: 0 });
  }

  async function handlePlayerSwitchMirror(sourceKey: string, silent = false): Promise<boolean> {
    if (!playerState || switchingPlayerMirror) return false;
    setSwitchingPlayerMirror(sourceKey);
    try {
      const curEpNum = playerState.detail.episodes[playerState.episodeIndex]?.number;
      const updated = await Promise.race([
        api.switchSource(playerState.detail, sourceKey),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`${mirrorLabel(sourceKey)} timed out`)), 20000)
        )
      ]);
      if (!updated.episodes?.length) {
        throw new Error(`${mirrorLabel(sourceKey)} returned no episodes`);
      }
      const nextIdx = Math.max(0, updated.episodes.findIndex((e) => e.number === curEpNum));
      setPlayerState({ detail: updated, episodeIndex: nextIdx });
      setSyncedDetail(updated);
      if (!silent) toast(`Switched to ${mirrorLabel(sourceKey)}`);
      return true;
    } catch (e) {
      if (!silent) toast(`Could not switch mirror: ${e}`);
      return false;
    } finally {
      setSwitchingPlayerMirror(null);
    }
  }

  // Curate top 10 diverse highlights (multi-mirror hits, 4K picks & uncensored favorites) with covers
  const heroSlides = useMemo(() => {
    const pool = [
      ...(homeData?.recommended || []),
      ...(homeData?.top4k || []),
      ...(homeData?.uncensoredRecommended || []),
      ...(homeData?.latest || [])
    ];
    const scored = new Map<string, { item: MediaItem; score: number }>();
    for (const it of pool) {
      if (!it?.cover || scored.has(it.id)) continue;
      const score =
        it.sources.length * 10 +
        (it.maxQuality === '4K' ? 8 : it.maxQuality === '1080p' ? 4 : 0) +
        (it.uncensored ? 3 : 0) +
        Math.min(5, it.genres.length);
      scored.set(it.id, { item: it, score });
    }
    return [...scored.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map((x) => x.item);
  }, [homeData]);

  useEffect(() => {
    if (!verified || tab !== 'home' || selectedItem || !heroAutoPlay || heroPaused || heroSlides.length <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      setHeroIdx((i) => (i + 1) % heroSlides.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [verified, tab, selectedItem, heroAutoPlay, heroPaused, heroSlides.length]);

  const featured = heroSlides[heroIdx % Math.max(1, heroSlides.length)] || homeData?.recommended[0] || null;
  const filteredSearchItems = (searchRes?.items || []).filter(
    (it) => !activeMirrorFilter || it.sources.includes(activeMirrorFilter)
  );
  const currentPalLine = PAL_LINES[palIdx];
  const activeFeed =
    tab === 'uncensored' ? feeds.uncensored : tab === 'top4k' ? feeds.top4k : feeds.all;

  return (
    <div className={`min-h-screen text-[#2b2038] ${barrelRoll ? 'do-barrel-roll' : ''} ${flipWorld ? 'do-flip' : ''} ${hackerTint ? 'hacker-tint' : ''}`}>
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            border: '2px solid #2b2038',
            boxShadow: '0 4px 0 #2b2038',
            background: '#ffd166',
            color: '#2b2038',
            fontWeight: 800,
            borderRadius: '14px'
          }
        }}
      />

      <AgeGate open={!verified} onVerified={acceptGate} />

      {/* Study Camouflage Screen (Alt+M) */}
      {studyCamo && (
        <div className="fixed inset-0 z-[100] overflow-y-auto bg-[#008080] p-4 font-sans text-black sm:p-8">
          <div className="mx-auto max-w-3xl border-2 border-black bg-[#c0c0c0] shadow-[6px_6px_0_#000]">
            <div className="flex items-center justify-between bg-[#000080] px-3 py-1.5 text-white">
              <span className="inline-flex items-center gap-2 text-xs font-bold">
                <BookOpen className="h-4 w-4" />
                StudyNotes_98 — Chapter 4 Review Sheet
              </span>
              <button
                type="button"
                onClick={() => setStudyCamo(false)}
                className="cursor-pointer border border-white bg-[#c0c0c0] px-2 py-0.5 text-xs font-bold text-black hover:bg-white"
              >
                Close
              </button>
            </div>
            <div className="flex flex-wrap gap-1 border-b border-gray-400 bg-[#d4d0c8] px-3 py-1.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => setStudyTab('notes')}
                className={`inline-flex cursor-pointer items-center gap-1 border border-black px-2.5 py-0.5 ${studyTab === 'notes' ? 'bg-white' : 'bg-[#c0c0c0]'}`}
              >
                <Calculator className="h-3 w-3" />
                Algebra &amp; Bio
              </button>
              <button
                type="button"
                onClick={() => setStudyTab('budget')}
                className={`inline-flex cursor-pointer items-center gap-1 border border-black px-2.5 py-0.5 ${studyTab === 'budget' ? 'bg-white' : 'bg-[#c0c0c0]'}`}
              >
                <FileSpreadsheet className="h-3 w-3" />
                Q4_Budget.xls
              </button>
              <button
                type="button"
                onClick={() => setStudyTab('inbox')}
                className={`inline-flex cursor-pointer items-center gap-1 border border-black px-2.5 py-0.5 ${studyTab === 'inbox' ? 'bg-white' : 'bg-[#c0c0c0]'}`}
              >
                <Mail className="h-3 w-3" />
                Inbox (3)
              </button>
            </div>

            <div className="space-y-4 bg-white p-6 text-sm">
              {studyTab === 'notes' ? (
                <>
                  <h1 className="text-xl font-bold text-[#000080]">Algebra &amp; Biology Notes</h1>
                  <p className="rounded border border-gray-300 bg-gray-50 p-3 text-xs">
                    1. Solve for x when x + 12 = 31. Show your steps cleanly for full credit. (Definitely studying rn.)
                  </p>
                  <table className="w-full border-collapse border border-black text-xs">
                    <thead>
                      <tr className="bg-gray-200">
                        <th className="border border-black p-2 text-left">Term</th>
                        <th className="border border-black p-2 text-left">Definition</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="border border-black p-2 font-bold">Mitochondria</td>
                        <td className="border border-black p-2">Powerhouse of the cell</td>
                      </tr>
                      <tr>
                        <td className="border border-black p-2 font-bold">Pythagorean Theorem</td>
                        <td className="border border-black p-2">a² + b² = c²</td>
                      </tr>
                      <tr>
                        <td className="border border-black p-2 font-bold">Chloroplast</td>
                        <td className="border border-black p-2">Makes plants touch grass automatically</td>
                      </tr>
                    </tbody>
                  </table>
                </>
              ) : studyTab === 'budget' ? (
                <>
                  <h1 className="text-xl font-bold text-[#000080]">Household Spreadsheet FY26</h1>
                  <table className="w-full border-collapse border border-black text-xs">
                    <thead>
                      <tr className="bg-gray-200">
                        <th className="border border-black p-2 text-left">Category</th>
                        <th className="border border-black p-2 text-right">Monthly Spend</th>
                        <th className="border border-black p-2 text-left">Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="border border-black p-2">Groceries</td>
                        <td className="border border-black p-2 text-right">$210.00</td>
                        <td className="border border-black p-2">Instant ramen &amp; energy drinks</td>
                      </tr>
                      <tr>
                        <td className="border border-black p-2">Wi-Fi</td>
                        <td className="border border-black p-2 text-right">$59.99</td>
                        <td className="border border-black p-2">Mission critical infrastructure</td>
                      </tr>
                      <tr>
                        <td className="border border-black p-2">Going Outside</td>
                        <td className="border border-black p-2 text-right">$0.00</td>
                        <td className="border border-black p-2">On track under budget</td>
                      </tr>
                    </tbody>
                  </table>
                </>
              ) : (
                <>
                  <h1 className="text-xl font-bold text-[#000080]">School / Work Mail</h1>
                  <div className="space-y-2 text-xs">
                    <div className="rounded border border-gray-300 bg-gray-50 p-2.5">
                      <strong>Prof. Smith:</strong> Great work on Chapter 4 triangles! Keep it up.
                    </div>
                    <div className="rounded border border-gray-300 bg-gray-50 p-2.5">
                      <strong>Reminder:</strong> Close tab gently before turning monitor around lol.
                    </div>
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={() => setStudyCamo(false)}
                className="retro-btn cursor-pointer rounded-xl bg-[#2ec4b6] px-4 py-2 text-xs font-bold text-white"
              >
                Coast Is Clear — Back to Site
              </button>
            </div>
          </div>
        </div>
      )}

      <Navbar
        activeTab={tab}
        query={query}
        partyMode={partyMode}
        missingSources={!extSnap.hasInstalled}
        updatesCount={(updateInfo?.app.updateAvailable ? 1 : 0) + (updateInfo?.packages.length || 0)}
        onNavigate={handleNavigate}
        onSearch={runSearch}
        onLockGate={lockGate}
        onSurprise={handleSurpriseMe}
        onOpenStore={() => setStoreOpen(true)}
      />

      {verified && (
        <main className="pb-16">
          {!extSnap.ready ? (
            <div className="mx-auto max-w-7xl space-y-8 px-4 py-6 sm:px-6">
              <div className="h-72 animate-pulse rounded-3xl border-2 border-[#e6dcc8] bg-white" />
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-6">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="aspect-[3/4] animate-pulse rounded-2xl border-2 border-[#e6dcc8] bg-white" />
                ))}
              </div>
            </div>
          ) : !extSnap.hasInstalled ? (
            <section className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
              <div className="retro-panel space-y-6 rounded-3xl bg-gradient-to-br from-[#ffe5ec] via-[#fff9ee] to-[#dff5ff] p-6 text-center sm:p-10">
                <img
                  src="/logo.svg"
                  alt="LustWave"
                  className="mx-auto h-24 w-24 drop-shadow-[0_6px_0_rgba(43,32,56,0.18)]"
                />
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#2b2038] bg-[#ffd166] px-3 py-1 text-xs font-extrabold text-[#2b2038]">
                    <Store className="h-3.5 w-3.5 text-[#ff5a79]" aria-hidden="true" />
                    <span>First-Run Setup</span>
                  </span>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#2b2038] sm:text-3xl">
                    Install a Source Repo to Start Watching
                  </h1>
                  <p className="mx-auto max-w-lg text-xs font-bold text-[#2b2038]/75 sm:text-sm">
                    {priorityRegistryEntry ? (
                      <>
                        LustWave ships clean with zero built-in sites. Install{' '}
                        <span className="font-extrabold text-[#ff5a79]">{priorityRegistryEntry.name}</span>
                        {priorityRegistryEntry.subtitle ? ` (${priorityRegistryEntry.subtitle})` : ''} from the official registry, or paste any repository URL below.
                      </>
                    ) : loadingRegistry ? (
                      'Fetching recommended source repositories from the LustWave registry...'
                    ) : (
                      'LustWave ships clean with zero built-in sites. Open Store to browse repositories or paste any repo.json URL below.'
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3">
                  {priorityRegistryEntry ? (
                    <button
                      type="button"
                      disabled={installingRepo}
                      onClick={() => void handleOneTapPriority()}
                      className="retro-btn font-display inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-[#ff5a79] px-6 py-3 text-sm font-bold text-white disabled:opacity-60"
                    >
                      {installingRepo ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      <span>
                        {installingRepo
                          ? `Installing ${priorityRegistryEntry.name}...`
                          : `Install ${priorityRegistryEntry.name}`}
                      </span>
                    </button>
                  ) : loadingRegistry ? (
                    <span className="inline-flex items-center gap-2 rounded-2xl border-2 border-[#2b2038] bg-white px-5 py-3 text-sm font-bold text-[#2b2038]">
                      <Loader2 className="h-4 w-4 animate-spin text-[#ff5a79]" />
                      <span>Loading Registry...</span>
                    </span>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => {
                      playToySfx('pop');
                      setStoreOpen(true);
                    }}
                    className="retro-btn font-display inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-white px-5 py-3 text-sm font-bold text-[#2b2038] hover:bg-[#ffd166]"
                  >
                    <Store className="h-4 w-4 text-[#2ec4b6]" />
                    <span>Open Store</span>
                  </button>
                </div>

                <form
                  onSubmit={handleQuickCustomRepo}
                  className="mx-auto flex max-w-lg flex-col gap-2 pt-2 sm:flex-row"
                >
                  <input
                    type="url"
                    value={quickRepoUrl}
                    onChange={(e) => setQuickRepoUrl(e.target.value)}
                    placeholder="Or paste custom repo.json link..."
                    className="flex-1 rounded-xl border-2 border-[#2b2038] bg-white px-3.5 py-2 text-xs font-bold text-[#2b2038] placeholder:text-[#2b2038]/40 focus:outline-none focus:ring-2 focus:ring-[#4cc9f0]"
                  />
                  <button
                    type="submit"
                    disabled={installingRepo || !quickRepoUrl.trim()}
                    className="retro-btn font-display inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#2ec4b6] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Repo</span>
                  </button>
                </form>
              </div>
            </section>
          ) : selectedItem ? (
            <DetailView
              seed={selectedItem}
              externalDetail={syncedDetail}
              onBack={() => {
                if (window.history.length > 1) window.history.back();
                else handleNavigate(tab);
              }}
              onSelectItem={openItem}
              onSearchTag={(tag) => void runSearch(tag)}
              onPlayEpisode={(detail, episodeIndex) => setPlayerState({ detail, episodeIndex })}
            />
          ) : tab === 'search' ? (
            <section className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
              <div className="retro-panel flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-white p-5">
                <div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#2b2038]">
                    Results for &ldquo;{query}&rdquo;
                  </h1>
                  {searchRes && (
                    <p className="mt-1 text-xs font-bold text-[#2b2038]/60">
                      {filteredSearchItems.length} titles loaded · {searchRes.facets.uncensoredCount} uncensored
                    </p>
                  )}
                </div>

                {searchRes && Object.keys(searchRes.facets.sources).length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        playToySfx('pop');
                        setActiveMirrorFilter(null);
                      }}
                      className={`retro-btn cursor-pointer rounded-xl px-3 py-1 text-xs font-bold ${
                        !activeMirrorFilter ? 'bg-[#ff5a79] text-white' : 'bg-white text-[#2b2038]'
                      }`}
                    >
                      All ({searchRes.items.length})
                    </button>
                    {Object.entries(searchRes.facets.sources).map(([src, count]) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => {
                          playToySfx('pop');
                          setActiveMirrorFilter(src === activeMirrorFilter ? null : src);
                        }}
                        className={`retro-btn cursor-pointer rounded-xl px-3 py-1 text-xs font-bold ${
                          activeMirrorFilter === src ? 'bg-[#ffd166] text-[#2b2038]' : 'bg-white text-[#2b2038]'
                        }`}
                      >
                        {mirrorLabel(src)} ({count})
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {searching ? (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div key={i} className="aspect-[3/4] animate-pulse rounded-2xl border-2 border-[#e6dcc8] bg-white" />
                  ))}
                </div>
              ) : filteredSearchItems.length === 0 ? (
                <div className="retro-panel rounded-3xl bg-white p-10 text-center font-display text-base font-bold text-[#2b2038]/80">
                  No matches found. Try another keyword or <code>uncensored</code>.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                  {filteredSearchItems.map((it) => (
                    <MediaCard key={it.id} item={it} onSelect={openItem} />
                  ))}
                </div>
              )}

              <div ref={bottomSentinelRef} className="flex justify-center py-6">
                {loadingMoreSearch ? (
                  <span className="inline-flex items-center gap-2 rounded-full border-2 border-[#2b2038] bg-white px-4 py-1.5 text-xs font-bold">
                    <Loader2 className="h-4 w-4 animate-spin text-[#ff5a79]" />
                    Loading more...
                  </span>
                ) : hasMoreSearch ? (
                  <button
                    type="button"
                    onClick={loadMoreSearch}
                    className="retro-btn cursor-pointer rounded-2xl bg-[#ffd166] px-5 py-2 font-display text-xs font-bold text-[#2b2038]"
                  >
                    Load More Results
                  </button>
                ) : null}
              </div>
            </section>
          ) : tab === 'uncensored' || tab === 'top4k' ? (
            <section className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
              <div
                className={`retro-panel rounded-3xl p-6 ${
                  tab === 'uncensored' ? 'bg-[#ff5a79] text-white' : 'bg-[#4cc9f0] text-[#2b2038]'
                }`}
              >
                <h1 className="font-display text-3xl font-bold tracking-tight">
                  {tab === 'uncensored' ? 'Uncensored Vault' : '4K Ultra HD Picks'}
                </h1>
                <p className="mt-1 text-xs font-bold opacity-90">
                  {tab === 'uncensored'
                    ? 'Scroll down for unlimited uncensored series'
                    : 'Scroll down for unlimited 4K Ultra HD releases'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {activeFeed.items.map((it) => (
                  <MediaCard key={it.id} item={it} onSelect={openItem} />
                ))}
              </div>

              <div ref={bottomSentinelRef} className="flex justify-center py-6">
                {activeFeed.loading ? (
                  <span className="inline-flex items-center gap-2 rounded-full border-2 border-[#2b2038] bg-white px-4 py-1.5 text-xs font-bold">
                    <Loader2 className="h-4 w-4 animate-spin text-[#ff5a79]" />
                    Loading page {activeFeed.page + 1}...
                  </span>
                ) : activeFeed.hasMore ? (
                  <button
                    type="button"
                    onClick={() => loadMoreFeed(tab === 'uncensored' ? 'uncensored' : 'top4k')}
                    className="retro-btn cursor-pointer rounded-2xl bg-[#ffd166] px-5 py-2 font-display text-xs font-bold text-[#2b2038]"
                  >
                    Load More
                  </button>
                ) : null}
              </div>
            </section>
          ) : (
            /* Home Discover View: Featured + Horizontal Infinite Carousels + Unlimited Vertical Explore Feed */
            <div className="mx-auto max-w-7xl space-y-10 px-4 py-6 sm:px-6">
              {loadingHome ? (
                <div className="space-y-8">
                  <div className="h-72 animate-pulse rounded-3xl border-2 border-[#e6dcc8] bg-white" />
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-6">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="aspect-[3/4] animate-pulse rounded-2xl border-2 border-[#e6dcc8] bg-white" />
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {featured && (
                    <section
                      aria-roledescription="carousel"
                      aria-label="Featured spotlights"
                      onMouseEnter={() => setHeroPaused(true)}
                      onMouseLeave={() => setHeroPaused(false)}
                      onFocus={() => setHeroPaused(true)}
                      onBlur={() => setHeroPaused(false)}
                      className="retro-panel relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#fff3c4] via-white to-[#dff5ff] p-6 sm:p-9"
                    >
                      {featured.cover && (
                        <img
                          key={`bg-${featured.id}`}
                          src={featured.cover}
                          alt=""
                          aria-hidden="true"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-[0.14] blur-2xl"
                        />
                      )}

                      <div key={`slide-${featured.id}`} className="hero-animate relative z-10 grid items-center gap-6 md:grid-cols-[1fr_230px]">
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#2b2038] bg-[#ffd166] px-3 py-1 text-xs font-extrabold text-[#2b2038] shadow-[0_2px_0_#2b2038]">
                              <Sparkles className="h-3.5 w-3.5 text-[#ff5a79]" aria-hidden="true" />
                              <span>Spotlight {heroSlides.length > 1 ? `${(heroIdx % heroSlides.length) + 1} / ${heroSlides.length}` : 'Today'}</span>
                            </span>
                            {featured.sources.length > 1 && (
                              <span className="rounded-full border-2 border-[#2b2038] bg-white px-2.5 py-0.5 text-[11px] font-extrabold text-[#2b2038]">
                                {featured.sources.length} Mirrors
                              </span>
                            )}
                          </div>

                          <h1 className="font-display text-3xl font-bold tracking-tight text-[#2b2038] sm:text-5xl">
                            {featured.title.replace(/\s*\[Uncensored\]$/i, '')}
                          </h1>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-[#2b2038]">
                            {featured.uncensored && (
                              <span className="rounded-lg border border-[#2b2038] bg-[#ff5a79] px-2.5 py-0.5 text-[11px] text-white uppercase">
                                Uncut
                              </span>
                            )}
                            <span className="rounded-lg border border-[#2b2038] bg-[#ffd166] px-2.5 py-0.5">
                              {featured.maxQuality}
                            </span>
                            {featured.year && (
                              <span className="rounded-lg border border-[#2b2038] bg-white px-2.5 py-0.5">
                                {featured.year}
                              </span>
                            )}
                            {featured.genres.filter((g) => !/^uncensored$/i.test(g)).slice(0, 4).map((g) => (
                              <button
                                key={g}
                                type="button"
                                onClick={() => {
                                  playToySfx('pop');
                                  void runSearch(g.toLowerCase());
                                }}
                                className="cursor-pointer rounded-full border border-[#dfd3bb] bg-white/90 px-2.5 py-0.5 text-[11px] font-bold text-[#2b2038] transition hover:border-[#2b2038] hover:bg-[#ffd166]"
                              >
                                {g}
                              </button>
                            ))}
                          </div>

                          <div className="flex flex-wrap gap-3 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                playToySfx('coin');
                                openItem(featured);
                              }}
                              className="retro-btn font-display inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-[#ff5a79] px-6 py-3 text-sm font-bold text-white hover:brightness-105"
                            >
                              <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                              <span>Watch Now</span>
                            </button>

                            <button
                              type="button"
                              onClick={handleSurpriseMe}
                              className="retro-btn font-display inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-white px-5 py-3 text-sm font-bold text-[#2b2038] hover:bg-[#ffd166]"
                            >
                              <Dices className="h-4 w-4 text-[#2ec4b6]" aria-hidden="true" />
                              <span>Surprise Me</span>
                            </button>
                          </div>

                          {/* Revolving Controls & Slide Dots */}
                          {heroSlides.length > 1 && (
                            <div className="flex flex-wrap items-center gap-2 pt-2">
                              <button
                                type="button"
                                aria-label="Previous spotlight"
                                onClick={() => {
                                  playToySfx('pop');
                                  setHeroIdx((i) => (i - 1 + heroSlides.length) % heroSlides.length);
                                }}
                                className="retro-btn cursor-pointer rounded-xl bg-white p-1.5 text-[#2b2038] hover:bg-[#ffd166]"
                              >
                                <ChevronLeft className="h-4 w-4" />
                              </button>

                              <button
                                type="button"
                                aria-label={heroAutoPlay ? 'Pause spotlight rotation' : 'Resume spotlight rotation'}
                                onClick={() => {
                                  playToySfx('pop');
                                  setHeroAutoPlay((a) => !a);
                                }}
                                className="retro-btn cursor-pointer rounded-xl bg-white p-1.5 text-[#2b2038] hover:bg-[#ffd166]"
                              >
                                {heroAutoPlay ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                              </button>

                              <div className="flex items-center gap-1.5 px-1">
                                {heroSlides.map((s, idx) => {
                                  const active = idx === (heroIdx % heroSlides.length);
                                  return (
                                    <button
                                      key={s.id}
                                      type="button"
                                      aria-label={`Go to spotlight ${idx + 1}: ${s.title}`}
                                      onClick={() => {
                                        playToySfx('pop');
                                        setHeroIdx(idx);
                                      }}
                                      className={`h-2.5 cursor-pointer rounded-full border border-[#2b2038] transition-all ${
                                        active ? 'w-7 bg-[#ff5a79]' : 'w-2.5 bg-white hover:bg-[#ffd166]'
                                      }`}
                                    />
                                  );
                                })}
                              </div>

                              <button
                                type="button"
                                aria-label="Next spotlight"
                                onClick={() => {
                                  playToySfx('pop');
                                  setHeroIdx((i) => (i + 1) % heroSlides.length);
                                }}
                                className="retro-btn cursor-pointer rounded-xl bg-white p-1.5 text-[#2b2038] hover:bg-[#ffd166]"
                              >
                                <ChevronRight className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </div>

                        {featured.cover && (
                          <div className="relative hidden w-fit max-w-[230px] self-center justify-self-center md:block">
                            <div className="pointer-events-none absolute inset-0 translate-x-2 translate-y-2 rotate-3 rounded-2xl border-2 border-[#2b2038] bg-[#ffd166]" />
                            <div className="pointer-events-none absolute inset-0 -translate-x-1.5 translate-y-1.5 -rotate-2 rounded-2xl border-2 border-[#2b2038] bg-[#4cc9f0]" />
                            <button
                              key={featured.id}
                              type="button"
                              onClick={() => {
                                playToySfx('pop');
                                openItem(featured);
                              }}
                              className="retro-card relative block cursor-pointer overflow-hidden rounded-2xl bg-white"
                            >
                              <img
                                src={featured.cover}
                                alt={featured.title}
                                fetchPriority="high"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                onError={(e) => {
                                  const img = e.currentTarget;
                                  if (!img.dataset.proxied) {
                                    img.dataset.proxied = '1';
                                    img.src = proxyImageFallback(featured.cover, featured.activeSource) || '';
                                  }
                                }}
                                className="block h-auto max-h-72 w-auto max-w-[220px] transition duration-300 hover:scale-[1.03]"
                              />
                            </button>
                          </div>
                        )}
                      </div>
                      {heroAutoPlay && !heroPaused && heroSlides.length > 1 && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-[#2b2038]/10">
                          <div
                            key={`bar-${featured.id}-${heroIdx}`}
                            className="hero-timer-bar h-full bg-[#ff5a79]"
                          />
                        </div>
                      )}
                    </section>
                  )}

                  {sections.map((sec) => {
                    const pState = secPages[sec.id] || { page: 1, loading: false, hasMore: true };
                    return (
                      <RowCarousel
                        key={sec.id}
                        title={sec.title}
                        items={sec.items}
                        onSelect={openItem}
                        hasMore={pState.hasMore}
                        loadingMore={pState.loading}
                        onLoadMore={() => loadMoreSection(sec.id)}
                      />
                    );
                  })}

                  {/* Unlimited Vertical Explore Feed at bottom of Home */}
                  <section className="space-y-4 pt-2">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-2xl font-bold tracking-tight text-[#2b2038]">
                        Explore All Releases
                      </h2>
                      <span className="text-xs font-bold text-[#2b2038]/55">
                        {feeds.all.items.length} loaded
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                      {feeds.all.items.map((it) => (
                        <MediaCard key={`exp-${it.id}`} item={it} onSelect={openItem} />
                      ))}
                    </div>

                    <div ref={bottomSentinelRef} className="flex justify-center py-6">
                      {feeds.all.loading ? (
                        <span className="inline-flex items-center gap-2 rounded-full border-2 border-[#2b2038] bg-white px-4 py-1.5 text-xs font-bold">
                          <Loader2 className="h-4 w-4 animate-spin text-[#ff5a79]" />
                          Loading more series...
                        </span>
                      ) : feeds.all.hasMore ? (
                        <button
                          type="button"
                          onClick={() => loadMoreFeed('all')}
                          className="retro-btn cursor-pointer rounded-2xl bg-[#ffd166] px-6 py-2 font-display text-xs font-bold text-[#2b2038]"
                        >
                          Load More Series
                        </button>
                      ) : null}
                    </div>
                  </section>
                </>
              )}
            </div>
          )}

          {/* Clean Footer */}
          <footer className="mx-auto mt-10 max-w-7xl px-4 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#e6dcc8] bg-white px-5 py-3.5 text-xs font-bold text-[#2b2038]/75">
              <button
                type="button"
                onClick={() => {
                  const next = (palIdx + 1) % PAL_LINES.length;
                  setPalIdx(next);
                  playToySfx('pop');
                  toast(PAL_LINES[next].text, { icon: PAL_LINES[next].icon });
                }}
                onDoubleClick={() => {
                  playToySfx('bonk');
                  toast('Stop double-tapping me lol', { icon: <Smile className="h-4 w-4 text-[#ff5a79]" /> });
                }}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#e6dcc8] bg-[#fff9ee] px-3 py-1 text-xs font-extrabold text-[#2b2038] transition hover:border-[#2b2038] hover:bg-[#ffd166]"
              >
                {currentPalLine.icon}
                <span>{PAL_MOODS[palIdx]}</span>
                <span className="hidden sm:inline font-bold text-[#2b2038]/70">· {currentPalLine.text}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = grassCount + 1;
                  setGrassCount(next);
                  playToySfx(next % 5 === 0 ? 'fanfare' : 'bonk');
                  if (next === 1) {
                    toast('That is a pixel tree, does not count lol', { icon: <Trees className="h-4 w-4 text-[#2ec4b6]" /> });
                  } else if (next === 3) {
                    toast('bro is aggressively petting a button on localhost', { icon: <Trees className="h-4 w-4 text-[#2ec4b6]" /> });
                  } else if (next % 5 === 0) {
                    confetti({ particleCount: 55, spread: 70, origin: { y: 0.9 } });
                    toast(`Achievement unlocked: Indoor Botanist x${next}!`, { icon: <PartyPopper className="h-4 w-4 text-[#ff5a79]" /> });
                  } else {
                    toast(`Grass petted (${next}x). Still indoors tho`, { icon: <Trees className="h-4 w-4 text-[#2ec4b6]" /> });
                  }
                }}
                className="retro-btn inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#2ec4b6]/25 px-3.5 py-1 font-bold text-[#2b2038] transition hover:bg-[#2ec4b6] hover:text-white"
              >
                <Trees className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Touch Grass{grassCount > 0 ? ` (${grassCount})` : ''}</span>
              </button>
            </div>
          </footer>
        </main>
      )}

      {verified && showTop && !playerState && (
        <button
          type="button"
          aria-label="Scroll back to top"
          onClick={() => {
            playToySfx('pop');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="retro-btn fixed bottom-5 left-5 z-40 inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#ffd166] px-3.5 py-2 font-display text-xs font-bold text-[#2b2038]"
        >
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
          <span>Top</span>
        </button>
      )}

      {verified && !playerState && <DownloadWidget />}

      <StoreModal
        open={storeOpen}
        updateInfo={updateInfo}
        onUpdateInfo={setUpdateInfo}
        onClose={() => setStoreOpen(false)}
        onChanged={() => {
          clearApiCaches();
          setReloadHomeKey((k) => k + 1);
        }}
      />

      {playerState && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#2b2038]/60">
              <div className="retro-panel rounded-2xl bg-white px-5 py-3 font-display text-sm font-bold text-[#2b2038]">
                Loading player...
              </div>
            </div>
          }
        >
          <VideoPlayer
            detail={playerState.detail}
            episodeIndex={playerState.episodeIndex}
            switchingMirror={switchingPlayerMirror}
            onSwitchMirror={handlePlayerSwitchMirror}
            onChangeEpisode={(idx) => setPlayerState({ detail: playerState.detail, episodeIndex: idx })}
            onClose={() => setPlayerState(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
