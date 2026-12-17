export interface SourceRef {
  source: string;
  name: string;
  url: string;
  maxQuality?: string;
  active?: boolean;
}

export interface MediaItem {
  id: string;
  title: string;
  englishTitle?: string;
  nativeTitle?: string;
  year?: string;
  durationMins?: number;
  cover: string | null;
  coverFallbacks?: string[];
  uncensored: boolean;
  activeSource: string | null;
  sources: string[];
  sourceRefs: SourceRef[];
  maxQuality: string;
  genres: string[];
}

export interface EpisodeRef {
  source: string;
  name: string;
  url: string;
}

export interface Episode {
  id: string;
  title: string;
  number: number;
  activeSource: string | null;
  sourceRefs: EpisodeRef[];
  url: string;
  date: string | null;
  thumbnail: string | null;
}

export interface MediaDetail extends MediaItem {
  synonyms?: string[];
  description: string | null;
  status: string;
  studios: string[];
  availableSources: SourceRef[];
  episodes: Episode[];
}

export interface HomeSection {
  id: string;
  title: string;
  items: MediaItem[];
}

export interface HomeResponse {
  sections: HomeSection[];
  recommended: MediaItem[];
  uncensoredRecommended: MediaItem[];
  top4k: MediaItem[];
  latest: MediaItem[];
}

export interface SearchResponse {
  items: MediaItem[];
  page: number;
  query: string;
  facets: {
    sources: Record<string, number>;
    genres: Record<string, number>;
    years: Record<string, number>;
    uncensoredCount: number;
  };
}

export interface SubtitleTrack {
  url: string;
  playbackUrl: string;
  needsProxy: boolean;
  lang: string;
  label: string;
  format: string;
  default: boolean;
}

export interface VideoStream {
  source: string;
  provider: string;
  url: string;
  playbackUrl: string;
  proxyUrl: string;
  needsProxy: boolean;
  quality: string;
  resolution: number;
  codec: string;
  container: string;
  label: string;
  headers: Record<string, string>;
  subtitles: SubtitleTrack[];
}

export interface SiteHealthStat {
  okCount: number;
  failCount: number;
  streakFail: number;
  lastMs: number;
  cooldownUntil: number;
  lastError: string | null;
}

export interface DownloadTask {
  id: string;
  title: string;
  fileName: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  status: 'downloading' | 'saving' | 'done' | 'error' | 'cancelled';
  path?: string | null;
  error?: string | null;
}
