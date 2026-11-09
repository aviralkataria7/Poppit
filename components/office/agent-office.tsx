'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import type { OfficeScene, OfficeSeat } from '@/lib/office-scene';

// Renders an AI agent office scene: the backdrop plus each agent at its seat, animated.
//
// Everything is laid out in percentages of the office's own coordinate space (scene.width ×
// scene.height) inside a box locked to that aspect ratio, so the whole scene scales as one unit
// and characters stay exactly on their desks at any container size — no resize listeners needed.

const FRAME_MS = 120;

type Props = {
  scene: OfficeScene;
  /** Frames per second budget: one shared clock drives every character. */
  frameMs?: number;
  className?: string;
};

export function AgentOffice({ scene, frameMs = FRAME_MS, className }: Props) {
  const tick = useAnimationClock(frameMs);
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <div
      role="img"
      aria-label={`${scene.name}: ${scene.seats.map((s) => s.role.name).join(', ')} at work`}
      className={cn('relative w-full overflow-hidden', className)}
      style={{ aspectRatio: `${scene.width} / ${scene.height}`, containerType: 'inline-size' }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- served pre-sized from the scene bundle */}
      <img src={scene.background} alt="" draggable={false} className="absolute inset-0 size-full select-none object-cover" />

      {scene.seats.map((seat, i) => (
        <AgentCharacter
          key={seat.id}
          seat={seat}
          tick={tick}
          // Start each agent on a different frame so they don't type in lockstep.
          offset={i * 3}
          style={{
            left: pct(seat.x, scene.width),
            top: pct(seat.y, scene.height),
            width: pct(seat.width, scene.width),
            zIndex: seat.zIndex,
          }}
        />
      ))}

      {/* Role tags live in their own layer above every character, so a tag is never hidden
          behind an agent sitting in front. Each is anchored to the top-center of its sprite. */}
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ zIndex: 1000 }}>
        {scene.seats.map((seat, i) => (
          <AgentTag
            key={seat.id}
            seat={seat}
            delay={i * -0.8}
            style={{ left: pct(seat.x + seat.width / 2, scene.width), top: pct(seat.y, scene.height) }}
          />
        ))}
      </div>
    </div>
  );
}

function AgentTag({ seat, delay, style }: { seat: OfficeSeat; delay: number; style: CSSProperties }) {
  const { role } = seat;
  return (
    // Font size tracks the office width (cqi), so tags scale with the scene and keep their
    // place above each agent; clamp keeps them readable when small and tidy when large.
    <div className="absolute -translate-x-1/2 -translate-y-full text-[clamp(9px,1.45cqi,14px)]" style={style}>
      <div className="agent-tag-bob flex flex-col items-center pb-[0.35em]" style={{ animationDelay: `${delay}s` }}>
        <div
          className="flex items-center gap-[0.35em] whitespace-nowrap rounded-full bg-white/95 py-[0.3em] pl-[0.3em] pr-[0.75em] font-semibold leading-none shadow-[0_6px_16px_-6px_rgba(32,33,42,0.45)] ring-1 ring-black/5 backdrop-blur"
          style={{ color: role.accent }}
        >
          <span
            className="flex size-[1.6em] items-center justify-center rounded-full text-[1.05em] leading-none"
            style={{ backgroundColor: role.tint }}
          >
            {role.emoji}
          </span>
          <span className="text-[#20212A]">{role.name}</span>
        </div>
        {/* pointer */}
        <span className="-mt-[0.3em] size-[0.6em] rotate-45 rounded-[0.12em] bg-white/95 shadow-[2px_2px_4px_-2px_rgba(32,33,42,0.3)]" />
      </div>
    </div>
  );
}

function AgentCharacter({ seat, tick, offset, style }: { seat: OfficeSeat; tick: number | null; offset: number; style: CSSProperties }) {
  const { character } = seat;
  const ready = useFramesReady(character.frames);
  const frame = ready && tick !== null ? (tick + offset) % character.frames.length : 0;

  return (
    <div
      className="absolute"
      style={{ ...style, aspectRatio: `${character.width} / ${character.height}` }}
      title={`${seat.role.name} · ${seat.label}`}
    >
      {/* All frames are stacked and only the current one is shown: swapping visibility of
          already-decoded images never flickers, unlike changing a single <img> src. */}
      {character.frames.map((src, f) => (
        // eslint-disable-next-line @next/next/no-img-element -- animation frames, already sized
        <img
          key={src}
          src={src}
          alt=""
          aria-hidden
          draggable={false}
          className="pointer-events-none absolute inset-0 size-full select-none object-contain"
          style={{ visibility: f === frame ? 'visible' : 'hidden' }}
        />
      ))}
    </div>
  );
}

/** A frame counter shared by every character; null when motion is reduced or the tab is hidden. */
function useAnimationClock(frameMs: number) {
  const [tick, setTick] = useState<number | null>(null);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: ReturnType<typeof setInterval> | undefined;

    const sync = () => {
      clearInterval(timer);
      timer = undefined;
      if (motion.matches || document.hidden) {
        setTick(null);
        return;
      }
      setTick((t) => t ?? 0);
      timer = setInterval(() => setTick((t) => (t ?? 0) + 1), frameMs);
    };

    sync();
    motion.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      motion.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [frameMs]);

  return tick;
}

/** True once every frame is decoded, so animation never shows a half-loaded frame. */
function useFramesReady(frames: string[]) {
  const key = frames.join('|');
  const [readyKey, setReadyKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      frames.map((src) => {
        const img = new Image();
        img.src = src;
        return img.decode().catch(() => undefined);
      }),
    ).then(() => !cancelled && setReadyKey(key));
    return () => {
      cancelled = true;
    };
    // `key` captures the frame list's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return readyKey === key;
}
