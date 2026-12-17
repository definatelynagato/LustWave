import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CheckCircle2, Download, FolderDown, Loader2, Trash2, X } from 'lucide-react';
import {
  cancelVideoDownload,
  dismissDownload,
  formatBytes,
  playToySfx,
  useDownloads
} from '../api';
import type { DownloadTask } from '../types';

const CIRCLE_SIZE = 60;
const MARGIN = 12;

interface BubbleUiState {
  x: number;
  y: number;
  open: boolean;
}

function defaultPos(): BubbleUiState {
  if (typeof window === 'undefined') return { x: 24, y: 24, open: false };
  return {
    x: Math.max(MARGIN, window.innerWidth - CIRCLE_SIZE - 18),
    y: Math.max(MARGIN, window.innerHeight - CIRCLE_SIZE - 22),
    open: false
  };
}

let bubbleState: BubbleUiState = defaultPos();
const bubbleSubs = new Set<() => void>();

function setBubbleState(patch: Partial<BubbleUiState>) {
  bubbleState = { ...bubbleState, ...patch };
  bubbleSubs.forEach((cb) => cb());
}

export function openDownloadPanel() {
  setBubbleState({ open: true });
}

function clampPos(x: number, y: number) {
  if (typeof window === 'undefined') return { x, y };
  const maxX = Math.max(MARGIN, window.innerWidth - CIRCLE_SIZE - MARGIN);
  const maxY = Math.max(MARGIN, window.innerHeight - CIRCLE_SIZE - MARGIN);
  return {
    x: Math.min(maxX, Math.max(MARGIN, x)),
    y: Math.min(maxY, Math.max(MARGIN, y))
  };
}

function useBubbleState() {
  return useSyncExternalStore(
    (cb) => {
      bubbleSubs.add(cb);
      return () => bubbleSubs.delete(cb);
    },
    () => bubbleState
  );
}

export function DownloadWidget() {
  const downloads = useDownloads();
  const { x, y, open } = useBubbleState();
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    function onResize() {
      const clamped = clampPos(bubbleState.x, bubbleState.y);
      if (clamped.x !== bubbleState.x || clamped.y !== bubbleState.y) {
        setBubbleState(clamped);
      }
    }
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (!downloads.length) return null;

  const active = downloads.filter((d) => d.status === 'downloading' || d.status === 'saving');
  const primary: DownloadTask = active[0] || downloads[0];
  const allDone = active.length === 0 && downloads.every((d) => d.status === 'done');
  const hasErr = active.length === 0 && downloads.some((d) => d.status === 'error');

  const avgPct =
    active.length > 0
      ? active.reduce((acc, d) => acc + (Number.isFinite(d.percent) ? d.percent : 0), 0) / active.length
      : allDone
        ? 100
        : primary.percent || 0;

  const clampedPct = Math.min(100, Math.max(0, Math.round(avgPct)));
  const r = 25;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - clampedPct / 100);

  const openLeft = typeof window !== 'undefined' ? x + CIRCLE_SIZE / 2 > window.innerWidth / 2 : true;
  const openAbove = typeof window !== 'undefined' ? y + CIRCLE_SIZE / 2 > window.innerHeight * 0.45 : true;

  function clearFinished() {
    playToySfx('pop');
    for (const d of downloads) {
      if (d.status !== 'downloading' && d.status !== 'saving') {
        dismissDownload(d.id);
      }
    }
  }

  return (
    <div
      style={{ left: `${x}px`, top: `${y}px` }}
      className="fixed z-[90] select-none"
    >
      {/* Dedicated Download Panel */}
      {open && (
        <div
          className={`retro-panel absolute w-[min(88vw,22rem)] overflow-hidden rounded-2xl bg-[#fff9ee] text-[#2b2038] ${
            openAbove ? 'bottom-[70px]' : 'top-[70px]'
          } ${openLeft ? 'right-0' : 'left-0'}`}
        >
          <div className="flex items-center justify-between border-b-2 border-[#2b2038] bg-[#ffd166] px-3.5 py-2 text-[#2b2038]">
            <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold">
              <FolderDown className="h-4 w-4 text-[#ff5a79]" aria-hidden="true" />
              <span>Downloads ({downloads.length})</span>
            </span>
            <div className="flex items-center gap-1.5">
              {downloads.some((d) => d.status !== 'downloading' && d.status !== 'saving') && (
                <button
                  type="button"
                  onClick={clearFinished}
                  title="Clear finished"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#2b2038] bg-white px-2 py-0.5 text-[10px] font-extrabold text-[#2b2038] hover:bg-[#ff5a79] hover:text-white"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  playToySfx('pop');
                  setBubbleState({ open: false });
                }}
                aria-label="Minimize downloads panel"
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-[#2b2038] bg-[#ff5a79] text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-72 space-y-2.5 overflow-y-auto overscroll-contain p-3">
            {downloads.map((dl) => {
              const isWorking = dl.status === 'downloading' || dl.status === 'saving';
              const isDone = dl.status === 'done';
              const isErr = dl.status === 'error';
              const pct = Math.min(100, Math.max(0, Math.round(dl.percent || 0)));

              return (
                <div
                  key={dl.id}
                  className="rounded-xl border-2 border-[#dfd3bb] bg-white p-2.5 text-xs font-bold text-[#2b2038]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-xs font-bold">{dl.title}</p>
                      <p className="mt-0.5 truncate text-[10px] font-bold text-[#2b2038]/60">
                        {isDone
                          ? `Complete · ${dl.path || `Downloads/${dl.fileName}`}`
                          : isErr
                            ? `Error: ${dl.error || 'Download failed'}`
                            : dl.status === 'cancelled'
                              ? 'Cancelled'
                              : dl.status === 'saving'
                                ? 'Saving to Downloads folder...'
                                : dl.totalBytes > 0
                                  ? `${formatBytes(dl.downloadedBytes)} / ${formatBytes(dl.totalBytes)}`
                                  : `${formatBytes(dl.downloadedBytes)} downloaded`}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        className={`rounded-md border border-[#2b2038]/25 px-1.5 py-0.5 text-[10px] font-extrabold ${
                          isDone
                            ? 'bg-[#2ec4b6]/25 text-[#2b2038]'
                            : isErr
                              ? 'bg-[#ff5a79] text-white'
                              : 'bg-[#ffd166] text-[#2b2038]'
                        }`}
                      >
                        {isDone ? 'Done' : isErr ? 'Err' : `${pct}%`}
                      </span>
                      <button
                        type="button"
                        aria-label={isWorking ? 'Cancel download' : 'Dismiss'}
                        onClick={() => {
                          playToySfx('pop');
                          if (isWorking) void cancelVideoDownload(dl.id);
                          else dismissDownload(dl.id);
                        }}
                        className="cursor-pointer rounded p-0.5 text-[#2b2038]/60 hover:text-[#ff5a79]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full border border-[#2b2038] bg-[#fff9ee]">
                    <div
                      className={`h-full transition-all duration-150 ${
                        isDone ? 'bg-[#2ec4b6]' : isErr ? 'bg-[#ff5a79]' : 'bg-[#ff5a79]'
                      }`}
                      style={{ width: `${isDone ? 100 : Math.max(4, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Draggable Circular Progress Bubble */}
      <button
        type="button"
        aria-label="Open downloads panel"
        title="Drag to move · Click for Downloads"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            origX: x,
            origY: y,
            moved: false
          };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d || d.pointerId !== e.pointerId) return;
          const dx = e.clientX - d.startX;
          const dy = e.clientY - d.startY;
          if (!d.moved && Math.hypot(dx, dy) > 6) {
            d.moved = true;
          }
          if (d.moved) {
            setBubbleState(clampPos(d.origX + dx, d.origY + dy));
          }
        }}
        onPointerUp={(e) => {
          const d = dragRef.current;
          if (!d || d.pointerId !== e.pointerId) return;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {}
          dragRef.current = null;
          setDragging(false);
          if (!d.moved) {
            playToySfx('pop');
            setBubbleState({ open: !open });
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setDragging(false);
        }}
        style={{ width: `${CIRCLE_SIZE}px`, height: `${CIRCLE_SIZE}px`, touchAction: 'none' }}
        className={`relative flex cursor-grab items-center justify-center rounded-full border-[2.5px] border-[#2b2038] shadow-[0_4px_0_#2b2038] transition-transform active:cursor-grabbing ${
          dragging ? 'scale-105' : 'hover:scale-105'
        } ${allDone ? 'bg-[#2ec4b6] text-white' : hasErr ? 'bg-[#ff5a79] text-white' : 'bg-white text-[#2b2038]'}`}
      >
        <svg
          width={CIRCLE_SIZE}
          height={CIRCLE_SIZE}
          viewBox={`0 0 ${CIRCLE_SIZE} ${CIRCLE_SIZE}`}
          className="pointer-events-none absolute inset-0 -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={CIRCLE_SIZE / 2}
            cy={CIRCLE_SIZE / 2}
            r={r}
            fill="none"
            stroke="rgba(43,32,56,0.14)"
            strokeWidth="4.5"
          />
          <circle
            cx={CIRCLE_SIZE / 2}
            cy={CIRCLE_SIZE / 2}
            r={r}
            fill="none"
            stroke={allDone ? '#ffffff' : hasErr ? '#ffd166' : '#ff5a79'}
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
          />
        </svg>

        <div className="pointer-events-none relative z-10 flex flex-col items-center justify-center leading-none">
          {active.length > 0 ? (
            clampedPct > 0 ? (
              <span className="font-display text-[12px] font-extrabold text-[#2b2038]">
                {clampedPct}%
              </span>
            ) : (
              <Loader2 className="h-5 w-5 animate-spin text-[#ff5a79]" aria-hidden="true" />
            )
          ) : allDone ? (
            <CheckCircle2 className="h-6 w-6 text-white" aria-hidden="true" />
          ) : (
            <Download className="h-5 w-5 text-[#2b2038]" aria-hidden="true" />
          )}
        </div>

        {downloads.length > 1 && (
          <span className="pointer-events-none absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-[#2b2038] bg-[#ffd166] px-1 text-[10px] font-extrabold text-[#2b2038]">
            {downloads.length}
          </span>
        )}
      </button>
    </div>
  );
}
