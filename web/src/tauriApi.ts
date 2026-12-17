import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { DownloadTask } from './types';

export const isTauriApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function downloadVideoNative(
  opts: { id: string; url: string; source: string; fileName: string; isHls: boolean },
  onProgress: (p: Partial<DownloadTask> & { id: string }) => void
): Promise<{ path: string; fileName: string }> {
  const unlisten = await listen<{
    id: string;
    fileName: string;
    downloadedBytes: number;
    totalBytes: number;
    percent: number;
    status: DownloadTask['status'];
    path?: string | null;
    error?: string | null;
  }>('download-progress', (ev) => {
    const p = ev.payload;
    if (p && p.id === opts.id) {
      onProgress({
        id: p.id,
        fileName: p.fileName,
        downloadedBytes: p.downloadedBytes,
        totalBytes: p.totalBytes,
        percent: p.percent,
        status: p.status,
        path: p.path ?? null,
        error: p.error ?? null
      });
    }
  });

  try {
    const res = await invoke<{
      path: string;
      fileName: string;
      mimeType: string;
      needsAndroidSave: boolean;
    }>('download_video', {
      req: {
        id: opts.id,
        url: opts.url,
        source: opts.source,
        fileName: opts.fileName,
        isHls: opts.isHls
      }
    });

    const androidBridge = (
      window as unknown as {
        LustWaveNative?: {
          saveToDownloads?: (tmpPath: string, fileName: string, mimeType: string) => string;
        };
      }
    ).LustWaveNative;

    let finalPath = res.path;
    if (res.needsAndroidSave && androidBridge?.saveToDownloads) {
      onProgress({ id: opts.id, status: 'saving', percent: 100 });
      const saved = androidBridge.saveToDownloads(res.path, res.fileName, res.mimeType);
      if (!saved || saved.startsWith('ERR:')) {
        throw new Error(saved || 'Android Downloads save failed');
      }
      finalPath = saved;
    }

    onProgress({
      id: opts.id,
      fileName: res.fileName,
      percent: 100,
      status: 'done',
      path: finalPath
    });
    return { path: finalPath, fileName: res.fileName };
  } finally {
    unlisten();
  }
}

export async function cancelDownloadNative(id: string): Promise<void> {
  await invoke('cancel_download', { id });
}
