import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { BookOpen, GraduationCap, Minus, PartyPopper, Smile, Sparkles, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { playToySfx } from '../api';

interface AgeGateProps {
  open: boolean;
  onVerified: () => void;
}

const BADGE_QUIPS = [
  'ooh shiny VIP sticker!!',
  'sticker polish +10 charisma',
  'secret club badge polished x3! ok now pick a button lol',
  'bro is still rubbing a digital sticker',
  'achievement unlocked: certified sticker goblin!'
];

export function AgeGate({ open, onVerified }: AgeGateProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [denied, setDenied] = useState(false);
  const [quizReply, setQuizReply] = useState<string | null>(null);
  const [windowNote, setWindowNote] = useState<string | null>(null);
  const [badgeClicks, setBadgeClicks] = useState(0);
  const [nawHovers, setNawHovers] = useState(0);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setDenied(false);
      setQuizReply(null);
      setWindowNote(null);
      setNawHovers(0);
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  if (!open) return null;

  function handleEnter() {
    playToySfx('fanfare');
    confetti({
      particleCount: 95,
      spread: 80,
      origin: { y: 0.6 },
      colors: ['#FF5A79', '#FFD166', '#4CC9F0', '#2EC4B6', '#9B5DE5']
    });
    toast('Welcome back to the treehouse, legend!', {
      icon: <PartyPopper className="h-4 w-4 text-[#ff5a79]" />
    });
    onVerified();
  }

  function teaseBtn(msg: string) {
    playToySfx('bonk');
    setWindowNote(msg);
  }

  const nawLabel =
    nawHovers === 0 ? 'Naw Sorry' : nawHovers === 1 ? 'Naw Sorry (fr?)' : 'Naw Sorry (bye homework)';

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'none' } as Record<string, string>)}
      aria-labelledby="age-gate-title"
      onCancel={(e) => e.preventDefault()}
      className="retro-panel fixed inset-0 m-auto w-[min(92vw,30rem)] overflow-hidden rounded-3xl bg-[#fff9ee] p-0 text-[#2b2038] outline-none"
    >
      <div className="flex items-center justify-between border-b-2 border-[#2b2038] bg-[#ffd166] px-4 py-2.5">
        <button
          type="button"
          onClick={() => {
            playToySfx('coin');
            setWindowNote('build 1998.69 · 100% hand-crafted treehouse software');
          }}
          className="inline-flex cursor-pointer items-center gap-2 font-display text-xs font-bold tracking-wide text-[#2b2038] hover:text-[#ff5a79]"
        >
          <img src="/logo.svg" alt="" className="h-4 w-4" />
          <span>LUSTWAVE_98.EXE</span>
        </button>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => teaseBtn('u cannot minimize responsibility bro')}
            aria-label="Minimize window"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border-2 border-[#2b2038] bg-white hover:bg-[#fff9ee]"
          >
            <Minus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => teaseBtn('already maximum silliness achieved')}
            aria-label="Maximize window"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border-2 border-[#2b2038] bg-[#4cc9f0] text-[#2b2038] hover:bg-white"
          >
            <Square className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={() => teaseBtn('nice try clicking X lol pick one of the buttons!')}
            aria-label="Close window"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border-2 border-[#2b2038] bg-[#ff5a79] text-white hover:opacity-90"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {windowNote && (
        <div
          role="status"
          className="flex items-center justify-center gap-1.5 border-b-2 border-[#2b2038] bg-[#4cc9f0]/25 px-4 py-1.5 text-center text-xs font-bold text-[#2b2038]"
        >
          <Smile className="h-3.5 w-3.5 shrink-0 text-[#ff5a79]" aria-hidden="true" />
          <span>{windowNote}</span>
        </div>
      )}

      {!denied ? (
        <div className="flex flex-col items-center p-7 text-center sm:p-9">
          <button
            type="button"
            onClick={() => {
              const next = badgeClicks + 1;
              setBadgeClicks(next);
              playToySfx(next === 5 ? 'fanfare' : 'coin');
              if (next === 5) {
                confetti({ particleCount: 55, spread: 70, origin: { y: 0.4 } });
              }
              setWindowNote(BADGE_QUIPS[Math.min(next - 1, BADGE_QUIPS.length - 1)]);
            }}
            className="mb-4 inline-flex cursor-pointer items-center gap-1.5 rounded-full border-2 border-[#2b2038] bg-[#ffd166] px-3.5 py-1 text-xs font-extrabold text-[#2b2038] transition hover:scale-105"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#ff5a79]" aria-hidden="true" />
            <span>VIP Cartoon Club 18+</span>
          </button>

          <h1
            id="age-gate-title"
            className="font-display text-3xl font-bold tracking-tight text-[#2b2038] sm:text-4xl"
          >
            Are u 18+ babe ?
          </h1>

          <p className="mt-3 max-w-sm rounded-2xl border-2 border-dashed border-[#2b2038]/20 bg-white px-4 py-2.5 text-sm font-bold leading-relaxed text-[#2b2038]/80">
            Zero homework allowed past this door. Confirm u are grown up enough to enter the cartoon arcade!
          </p>

          <div className="mt-7 flex w-full flex-col gap-3">
            <button
              type="button"
              autoFocus
              onClick={handleEnter}
              className="retro-btn font-display w-full cursor-pointer rounded-2xl bg-[#2ec4b6] px-5 py-3.5 text-base font-bold text-white hover:brightness-105"
            >
              Yesssssssss daddyyyyy
            </button>

            <button
              type="button"
              onMouseEnter={() => setNawHovers((n) => n + 1)}
              onClick={() => {
                playToySfx('bonk');
                setWindowNote(null);
                setDenied(true);
              }}
              className="retro-btn font-display w-full cursor-pointer rounded-2xl bg-[#ff5a79] px-5 py-3 text-sm font-bold text-white hover:brightness-105"
            >
              {nawLabel}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center p-7 text-center sm:p-9">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[#2b2038] bg-[#4cc9f0]/30">
            <BookOpen className="h-7 w-7 text-[#2b2038]" aria-hidden="true" />
          </div>

          <h1
            id="age-gate-title"
            className="font-display text-3xl font-bold tracking-tight text-[#ff5a79] sm:text-4xl"
          >
            GO n study chud
          </h1>

          <p className="mt-2.5 text-sm font-bold text-[#2b2038]/75">
            Treehouse drawbridge CLOSED. Grab ur backpack &amp; go solve some triangles!
          </p>

          <div className="mt-5 w-full rounded-2xl border-2 border-[#2b2038] bg-[#ffd166]/45 p-4 text-left">
            <p className="font-display flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#2b2038]">
              <GraduationCap className="h-3.5 w-3.5 text-[#ff5a79]" aria-hidden="true" />
              <span>EMERGENCY POP QUIZ:</span>
            </p>
            <p className="mt-1 text-sm font-extrabold">What is 9 + 10?</p>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  playToySfx('bonk');
                  setQuizReply('WRONG!! Straight back to 3rd grade vine humor jail');
                }}
                className="retro-btn cursor-pointer rounded-xl bg-white px-4 py-1 text-xs font-extrabold"
              >
                21
              </button>
              <button
                type="button"
                onClick={() => {
                  playToySfx('coin');
                  setQuizReply('ok Einstein... STILL DENIED lol go read chapter 4');
                }}
                className="retro-btn cursor-pointer rounded-xl bg-white px-4 py-1 text-xs font-extrabold"
              >
                19
              </button>
            </div>
            {quizReply && <p className="mt-2.5 text-xs font-extrabold text-[#2b2038]">{quizReply}</p>}
          </div>

          <button
            type="button"
            onClick={() => {
              playToySfx('pop');
              setDenied(false);
            }}
            className="mt-5 cursor-pointer text-xs font-bold text-[#2b2038]/65 underline hover:text-[#ff5a79]"
          >
            wait i clicked the wrong button lemme re-read
          </button>
        </div>
      )}
    </dialog>
  );
}
