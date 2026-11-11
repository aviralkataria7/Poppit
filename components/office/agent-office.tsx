'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import type { OfficeScene, OfficeSeat } from '@/lib/office-scene';
import type { AgentStatus } from '@/lib/orchestration/types';
import { statusLabel } from '@/components/agents/status-label';

// Renders an AI agent office scene: the backdrop plus each agent at its seat, animated.
//
// Everything is laid out in percentages of the office's own coordinate space (scene.width ×
// scene.height) inside a box locked to that aspect ratio, so the whole scene scales as one unit
// and characters stay exactly on their desks at any container size — no resize listeners needed.
// In 'fill' mode that box is sized and cropped with CSS container units, so the same holds.
//
// Pass `onSelect` to make agents clickable (character or tag); `selectedId` highlights one.

const FRAME_MS = 120;

type Selection = {
  /** Seat id of the highlighted agent. */
  selectedId?: string | null;
  /** Makes agents clickable; called with the clicked agent's seat id. */
  onSelect?: (seatId: string) => void;
  /** An agent's live status by role id; shown as a dot on its tag. */
  statusOf?: (roleId: string) => AgentStatus['status'] | null;
};

type Props = Selection & {
  scene: OfficeScene;
  /**
   * 'width' (default): fill the container's width; height follows the office's aspect ratio.
   * 'fill': fill a container of any shape. The scene scales like object-fit: cover, centered on
   *         the agents, but never so far that an agent or its tag is cropped; any leftover space
   *         shows a blurred copy of the office. The container must have a definite height.
   */
  fit?: 'width' | 'fill';
  /** Milliseconds per animation frame; one shared clock drives every character. */
  frameMs?: number;
  className?: string;
};

export function AgentOffice({ scene, fit = 'width', frameMs = FRAME_MS, className, selectedId, onSelect, statusOf }: Props) {
  const label = `${scene.name}: ${scene.seats.filter((s) => !s.vacant).map((s) => s.role.name).join(', ')} at work`;
  const sceneProps = { scene, frameMs, label, selectedId, onSelect, statusOf };

  if (fit === 'width') {
    return <Scene {...sceneProps} className={cn('relative w-full', className)} />;
  }

  return (
    // A size container, so the scene box below can be sized from both its width and height (cqw/cqh).
    <div className={cn('relative size-full overflow-hidden', className)} style={{ containerType: 'size' }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative backdrop for any uncovered space */}
      <img src={scene.background} alt="" aria-hidden draggable={false} className="absolute inset-0 size-full scale-125 select-none object-cover blur-xl saturate-125" />
      <Scene {...sceneProps} className="absolute" style={fillStyle(scene)} />
    </div>
  );
}

/**
 * Size and position for the scene box in 'fill' mode, in pure CSS so it tracks resizes for free.
 * Width is the "cover" width, capped so the agents' bounding box (plus room for their tags) still
 * fits; offsets put the agents' center in the middle, clamped so no empty edge shows unless the cap
 * forced the scene smaller than the container.
 */
function fillStyle(scene: OfficeScene): CSSProperties {
  const { width: W, height: H, seats } = scene;
  if (seats.length === 0) return coverAt(W / H, 0.5, 0.5, 1, 1);

  // Agents' bounds in office fractions, padded for the tags that sit above and overhang the sprites.
  const tagPadX = 0.06;
  const tagPadY = 0.07;
  const x0 = Math.max(0, Math.min(...seats.map((s) => s.x)) / W - tagPadX);
  const x1 = Math.min(1, Math.max(...seats.map((s) => s.x + s.width)) / W + tagPadX);
  const y0 = Math.max(0, Math.min(...seats.map((s) => s.y)) / H - tagPadY);
  const y1 = Math.min(1, Math.max(...seats.map((s) => s.y + (s.width * s.character.height) / s.character.width)) / H);

  return coverAt(W / H, (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0);
}

function coverAt(ratio: number, fx: number, fy: number, spanX: number, spanY: number): CSSProperties {
  const w = `min(max(100cqw, 100cqh * ${ratio}), 100cqw / ${spanX}, 100cqh * ${ratio} / ${spanY})`;
  const h = `(${w}) / ${ratio}`;
  // clamp(lo, preferred, hi) with lo/hi ordered for both overflow (crop) and underflow (gap) cases.
  const offset = (container: string, size: string, focus: number) =>
    `clamp(min(0px, ${container} - ${size}), ${container} / 2 - ${focus} * ${size}, max(0px, ${container} - ${size}))`;
  // Feather the edges so the scene melts into the blurred backdrop instead of showing a hard seam.
  const fade = (dir: string) => `linear-gradient(${dir}, transparent, #000 7%, #000 93%, transparent)`;
  return {
    maskImage: `${fade('to bottom')}, ${fade('to right')}`,
    maskComposite: 'intersect',
    width: `calc(${w})`,
    left: offset('100cqw', `(${w})`, fx),
    top: offset('100cqh', `(${h})`, fy),
  };
}

type SceneProps = Selection & { scene: OfficeScene; frameMs: number; label: string; className?: string; style?: CSSProperties };

function Scene({ scene, frameMs, label, className, style, selectedId, onSelect, statusOf }: SceneProps) {
  const tick = useAnimationClock(frameMs);
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const interactive = !!onSelect;

  return (
    <div
      // Interactive scenes contain buttons, which a role="img" would hide from assistive tech.
      role={interactive ? 'group' : 'img'}
      aria-label={label}
      className={cn('overflow-hidden', className)}
      // Its own inline-size container: tags size their text from the scene's width (cqi).
      style={{ ...style, aspectRatio: `${scene.width} / ${scene.height}`, containerType: 'inline-size' }}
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
          selected={seat.id === selectedId}
          // A vacant ("TBD") desk can't be opened.
          onSelect={seat.vacant ? undefined : onSelect}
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
            selected={seat.id === selectedId}
            onSelect={seat.vacant ? undefined : onSelect}
            status={seat.vacant ? null : (statusOf?.(seat.role.id) ?? null)}
            style={{ left: pct(seat.x + seat.width / 2, scene.width), top: pct(seat.y, scene.height) }}
          />
        ))}
      </div>
    </div>
  );
}

type AgentPartProps = { seat: OfficeSeat; selected: boolean; onSelect?: (seatId: string) => void; style: CSSProperties };

function AgentTag({ seat, delay, selected, onSelect, style, status }: AgentPartProps & { delay: number; status: AgentStatus['status'] | null }) {
  const { role } = seat;
  return (
    // Font size tracks the office width (cqi), so tags scale with the scene and keep their
    // place above each agent; clamp keeps them readable when small and tidy when large.
    <div
      className="absolute -translate-x-1/2 -translate-y-full text-[clamp(9px,1.45cqi,14px)]"
      style={{ ...style, zIndex: selected ? 1 : undefined }}
    >
      <div
        className={cn('agent-tag-bob flex origin-bottom flex-col items-center pb-[0.35em] transition-transform duration-300', selected && 'scale-110')}
        style={{ animationDelay: `${delay}s` }}
      >
        <div
          // Mouse users can click the tag too; keyboard users reach the agent's character button.
          onClick={onSelect ? () => onSelect(seat.id) : undefined}
          className={cn(
            'flex items-center gap-[0.35em] whitespace-nowrap rounded-full py-[0.3em] pl-[0.3em] pr-[0.75em] font-semibold leading-none ring-1 backdrop-blur transition-colors duration-300',
            onSelect && 'pointer-events-auto cursor-pointer',
            selected
              ? 'text-white shadow-[0_8px_20px_-6px_var(--accent)] ring-white/40'
              : 'bg-white/95 text-[#20212A] shadow-[0_6px_16px_-6px_rgba(32,33,42,0.45)] ring-black/5',
          )}
          style={{ '--accent': role.accent, backgroundColor: selected ? role.accent : undefined } as CSSProperties}
        >
          <span
            className="flex size-[1.6em] items-center justify-center rounded-full text-[1.05em] leading-none"
            style={{ backgroundColor: selected ? 'rgba(255,255,255,0.22)' : role.tint }}
          >
            {role.emoji}
          </span>
          <span>{role.name}</span>
          {status && status !== 'idle' && (
            <span
              title={statusLabel({ status }).text}
              className={cn('size-[0.55em] shrink-0 rounded-full ring-[0.12em] ring-white/80', statusLabel({ status }).dot)}
            />
          )}
        </div>
        {/* pointer */}
        <span
          className="-mt-[0.3em] size-[0.6em] rotate-45 rounded-[0.12em] shadow-[2px_2px_4px_-2px_rgba(32,33,42,0.3)] transition-colors duration-300"
          style={{ backgroundColor: selected ? role.accent : 'rgba(255,255,255,0.95)' }}
        />
      </div>
    </div>
  );
}

function AgentCharacter({ seat, tick, offset, selected, onSelect, style }: AgentPartProps & { tick: number | null; offset: number }) {
  const { character, role } = seat;
  const ready = useFramesReady(character.frames);
  const frame = ready && tick !== null ? (tick + offset) % character.frames.length : 0;

  const frames = character.frames.map((src, f) => (
    // All frames are stacked and only the current one is shown: swapping visibility of
    // already-decoded images never flickers, unlike changing a single <img> src.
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
  ));

  const boxStyle: CSSProperties = {
    ...style,
    aspectRatio: `${character.width} / ${character.height}`,
    // A glow in the role's color that follows the sprite's outline.
    filter: selected ? `drop-shadow(0 0 0.35cqi ${role.accent}) drop-shadow(0 0 1.4cqi ${role.accent}99)` : undefined,
  };

  if (!onSelect) {
    return (
      <div className="absolute" style={boxStyle} title={`${role.name} · ${seat.label}`} data-seat-id={seat.id}>
        {frames}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelect(seat.id)}
      data-seat-id={seat.id}
      aria-pressed={selected}
      aria-label={`${role.name}, ${seat.label}`}
      title={role.name}
      className={cn(
        'absolute cursor-pointer rounded-[1cqi] outline-none transition-[filter] duration-300',
        'focus-visible:ring-[0.3cqi] focus-visible:ring-white/90',
        !selected && 'hover:brightness-110 hover:drop-shadow-[0_0_0.6cqi_rgba(255,255,255,0.9)]',
      )}
      style={boxStyle}
    >
      {frames}
    </button>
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
