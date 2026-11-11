"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  Hash,
  ImagePlus,
  Link2,
  Loader2,
  Pencil,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CAPTION_LIMITS,
  DEFAULT_OPTIONS,
  POST_PLATFORMS,
  TITLE_LIMITS,
  YOUTUBE_PRIVACY,
  isVideo,
  mediaProblem,
  type PostMedia,
  type PostOptions,
  type PostPlatform,
  type PostStatus,
} from "@/lib/posts/types";
import { card, PLATFORM_META } from "./platforms";
import { PlatformPreview } from "./post-preview";
import { ImageEditor } from "./image-editor";
import { MediaThumb } from "./media-thumb";

// Create Post: the form on the left, a live preview for each selected platform on the right.
// Images come from an upload or AI generation (both stored on ImageKit) and can be edited with
// ImageKit's transformations; the preview always shows the current version. "Schedule Post" saves
// everything with status "scheduled", and an Inngest job publishes it at that time to the user's
// connected YouTube and Instagram accounts; "Save draft" keeps it unscheduled. Only platforms with a
// connected account can be picked, and each one posts to the account chosen here.
// With a postId it edits an existing, unpublished post: change anything, or just reschedule it.

export type ComposerInitial = {
  title: string;
  caption: string;
  hashtags: string[];
  platforms: PostPlatform[];
  media: PostMedia[];
  draftId: string | null;
  /** When editing: the post's current status, schedule, accounts and options. */
  status?: PostStatus;
  schedule?: { date: string; time: string; timeZone: string } | null;
  targets?: { platform: PostPlatform; accountId: string }[];
  options?: PostOptions;
};

/** The user's connected accounts (no tokens: those stay on the server). */
export type ComposerConnection = {
  connected: boolean;
  accounts: { id: string; platform: PostPlatform; label: string }[];
};

const EMPTY: ComposerInitial = {
  title: "",
  caption: "",
  hashtags: [],
  platforms: ["instagram"],
  media: [],
  draftId: null,
};
const FORMAT_FOR: Record<PostPlatform, "portrait" | "story" | "landscape"> = {
  instagram: "portrait",
  youtube: "story",
};

const inputClass =
  "w-full rounded-xl bg-[#F7F6FA] px-3.5 text-sm text-[#20212A] outline-none ring-1 ring-[#20212A]/[0.06] transition placeholder:text-[#20212A]/35 focus:bg-white focus:ring-2 focus:ring-[#E89B00]/40";

const pad = (n: number) => String(n).padStart(2, "0");
const localDate = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Splits "#launch, summer sale #new" into ['#launch', '#summersale', '#new']. */
function parseHashtags(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,\n]+|\s+(?=#)/)
        .map((t) =>
          t
            .trim()
            .replace(/^#+/, "")
            .replace(/[^\p{L}\p{N}_]/gu, ""),
        )
        .filter(Boolean)
        .map((t) => `#${t}`),
    ),
  ].slice(0, 30);
}

export function PostComposer({
  account,
  connection,
  initial = EMPTY,
  postId,
}: {
  account: string;
  connection: ComposerConnection;
  initial?: ComposerInitial;
  postId?: string;
}) {
  const editingPost = Boolean(postId);
  const router = useRouter();
  const [title, setTitle] = useState(initial.title);
  const [caption, setCaption] = useState(initial.caption);
  const [hashtags, setHashtags] = useState<string[]>(initial.hashtags);
  const [tagInput, setTagInput] = useState("");
  // Only platforms with a connected account can be picked. Without any (not connected yet), the
  // post can still be written and saved as a draft.
  const available = POST_PLATFORMS.filter((p) =>
    connection.accounts.some((a) => a.platform === p),
  );
  const [platforms, setPlatforms] = useState<PostPlatform[]>(() => {
    const kept = initial.platforms.filter((p) => available.includes(p));
    if (kept.length) return kept;
    if (available.length) return [available[0]];
    return initial.platforms.length ? initial.platforms : ["instagram"];
  });
  const [accountFor, setAccountFor] = useState<
    Partial<Record<PostPlatform, string>>
  >(() => {
    const picked: Partial<Record<PostPlatform, string>> = {};
    for (const p of available) {
      const saved = initial.targets?.find(
        (t) =>
          t.platform === p &&
          connection.accounts.some((a) => a.id === t.accountId),
      );
      picked[p] =
        saved?.accountId ??
        connection.accounts.find((a) => a.platform === p)!.id;
    }
    return picked;
  });
  const [options, setOptions] = useState<PostOptions>(
    initial.options ?? DEFAULT_OPTIONS,
  );
  const [media, setMedia] = useState<PostMedia[]>(initial.media);
  const [selected, setSelected] = useState(0);
  const [previewPlatform, setPreviewPlatform] = useState<PostPlatform>(
    platforms[0],
  );
  const [editing, setEditing] = useState<number | null>(null);

  // Schedule: filled in on the client (the server doesn't know the user's time zone).
  // An existing post starts from its saved schedule.
  const [date, setDate] = useState(initial.schedule?.date ?? "");
  const [time, setTime] = useState(initial.schedule?.time ?? "10:00");
  const [timeZone, setTimeZone] = useState(initial.schedule?.timeZone ?? "");
  const [zones, setZones] = useState<string[]>([]);
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!initial.schedule) {
      setDate(localDate(new Date(Date.now() + 86_400_000)));
      setTimeZone(tz);
    }
    const all =
      typeof Intl.supportedValuesOf === "function"
        ? Intl.supportedValuesOf("timeZone")
        : [tz];
    const wanted = [initial.schedule?.timeZone, tz].filter(
      (z): z is string => !!z && !all.includes(z),
    );
    setZones([...wanted, ...all]);
  }, [initial.schedule]);

  const [saving, setSaving] = useState<"scheduled" | "draft" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep the preview on a selected platform.
  useEffect(() => {
    if (!platforms.includes(previewPlatform)) setPreviewPlatform(platforms[0]);
  }, [platforms, previewPlatform]);

  const accountsOf = (p: PostPlatform) =>
    connection.accounts.filter((a) => a.platform === p);
  const accountLabel = (p: PostPlatform) =>
    connection.accounts.find((a) => a.id === accountFor[p])?.label ?? account;
  const canPublish =
    connection.connected && platforms.every((p) => available.includes(p));
  const problems = [
    ...new Set(
      platforms
        .map((p) => mediaProblem(p, media))
        .filter((x): x is string => !!x),
    ),
  ];
  if (platforms.includes("youtube") && !title.trim())
    problems.push("YouTube needs a title.");
  const titleLimit = Math.min(...platforms.map((p) => TITLE_LIMITS[p]));

  const togglePlatform = (p: PostPlatform) =>
    setPlatforms((current) =>
      current.includes(p)
        ? current.length > 1
          ? current.filter((x) => x !== p)
          : current
        : [...current, p],
    );

  const addTags = (text: string) => {
    const tags = parseHashtags(text);
    if (tags.length)
      setHashtags((h) => [...new Set([...h, ...tags])].slice(0, 30));
    setTagInput("");
  };

  const limit = Math.min(...platforms.map((p) => CAPTION_LIMITS[p]));
  const captionLength =
    caption.length + (hashtags.length ? hashtags.join(" ").length + 1 : 0);
  const current = media[selected] ?? media[0] ?? null;

  const addMedia = (m: PostMedia) => {
    setMedia((list) => [...list, m].slice(0, 10));
    setSelected(media.length);
  };

  const save = async (status: "scheduled" | "draft") => {
    setSaving(status);
    setError(null);
    try {
      const res = await fetch(
        postId ? `/api/posts/${encodeURIComponent(postId)}` : "/api/posts",
        {
          method: postId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            caption: caption.trim(),
            hashtags,
            platforms,
            targets: platforms
              .filter((p) => accountFor[p])
              .map((p) => ({ platform: p, accountId: accountFor[p]! })),
            media,
            options,
            status,
            schedule:
              status === "scheduled" || date ? { date, time, timeZone } : null,
            draftId: initial.draftId,
          }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : "Could not save the post.",
        );
      router.push("/dashboard/posts");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the post.");
      setSaving(null);
    }
  };

  return (
    <div className="grid gap-6 animate-in fade-in slide-in-from-bottom-2 duration-500 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
      {/* ---------- form ---------- */}
      <div className="min-w-0 space-y-6">
        <section className={cn(card, "flex items-center gap-3 p-5 sm:p-6")}>
          <Link
            href="/dashboard/posts"
            aria-label="Back to posts"
            className="flex size-10 items-center justify-center rounded-xl text-[#20212A]/55 transition hover:bg-[#F4F2F9] hover:text-[#20212A]"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold tracking-tight text-[#20212A]">
              {editingPost ? "Edit post" : "Create post"}
            </h1>
            <p className="text-sm text-[#20212A]/50">
              {editingPost
                ? initial.status === "scheduled"
                  ? "Not published yet: change anything, or pick a new time to reschedule it"
                  : "Finish it and schedule it when it’s ready"
                : initial.draftId
                  ? "From an AI draft: review, add an image and schedule it"
                  : "Write it, add an image, and schedule it"}
            </p>
          </div>
          {initial.draftId && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFECEC] px-2.5 py-1 text-xs font-semibold text-[#FF5C5C]">
              <Sparkles className="size-3.5" /> AI draft
            </span>
          )}
        </section>

        <section className={cn(card, "space-y-5 p-5 sm:p-6")}>
          <Block
            label="Platforms"
            hint={available.length ? "Pick one or more" : undefined}
          >
            {available.length === 0 ? (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#FFF8E6] p-3.5 ring-1 ring-[#E89B00]/25">
                <span className="flex size-9 items-center justify-center rounded-xl bg-white text-[#E89B00]">
                  <Link2 className="size-4" />
                </span>
                <p className="min-w-0 flex-1 text-sm text-[#20212A]/70">
                  Connect YouTube or Instagram to publish. You can still save this as a draft.
                </p>
                <Link
                  href="/dashboard/settings/integrations"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#20212A] px-3.5 text-sm font-semibold text-white transition hover:bg-[#33343f]"
                >
                  <Settings2 className="size-4" />{" "}
                  Connect accounts
                </Link>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {available.map((p) => {
                    const meta = PLATFORM_META[p];
                    const on = platforms.includes(p);
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => togglePlatform(p)}
                        aria-pressed={on}
                        className={cn(
                          "inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold ring-1 transition",
                          on
                            ? "ring-2"
                            : "bg-white text-[#20212A]/60 ring-[#20212A]/10 hover:ring-[#20212A]/25",
                        )}
                        style={
                          on
                            ? {
                                background: meta.tint,
                                color: meta.color,
                                ["--tw-ring-color" as string]: meta.color,
                              }
                            : undefined
                        }
                      >
                        <meta.Icon className="size-4" /> {meta.label}
                      </button>
                    );
                  })}
                </div>
                {/* The account each platform posts to (a picker when there's more than one). */}
                <ul className="space-y-1.5">
                  {platforms
                    .filter((p) => available.includes(p))
                    .map((p) => {
                      const meta = PLATFORM_META[p];
                      const list = accountsOf(p);
                      return (
                        <li
                          key={p}
                          className="flex items-center gap-2.5 rounded-xl bg-[#F7F6FA] px-3 py-2 text-sm"
                        >
                          <meta.Icon
                            className="size-4 shrink-0"
                            style={{ color: meta.color }}
                          />
                          <span className="text-[#20212A]/55">Posts to</span>
                          {list.length > 1 ? (
                            <select
                              value={accountFor[p]}
                              onChange={(e) =>
                                setAccountFor((cur) => ({
                                  ...cur,
                                  [p]: e.target.value,
                                }))
                              }
                              aria-label={`${meta.label} account`}
                              className="min-w-0 flex-1 rounded-lg bg-white px-2 py-1 font-semibold text-[#20212A] outline-none ring-1 ring-[#20212A]/10 focus:ring-2 focus:ring-[#E89B00]/40"
                            >
                              {list.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="min-w-0 truncate font-semibold text-[#20212A]">
                              {list[0]?.label}
                            </span>
                          )}
                        </li>
                      );
                    })}
                </ul>
              </div>
            )}
          </Block>

          <Block
            label="Title"
            hint={
              platforms.includes("youtube")
                ? "Required for YouTube"
                : "For you, and the YouTube title"
            }
          >
            <input
              value={title}
              maxLength={titleLimit}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Oat latte launch"
              className={cn(inputClass, "h-11")}
            />
          </Block>

          <Block
            label="Caption"
            hint={`${captionLength} / ${limit}`}
            hintClass={captionLength > limit ? "text-[#B42318]" : undefined}
          >
            <textarea
              value={caption}
              rows={6}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write your caption. Start with a hook: it's what people see first."
              className={cn(inputClass, "resize-y py-3 leading-relaxed")}
            />
          </Block>

          <Block label="Hashtags" hint={`${hashtags.length} / 30`}>
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[#F7F6FA] p-2 ring-1 ring-[#20212A]/[0.06] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#E89B00]/40">
              {hashtags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#E5F3FF] px-2 py-1 text-xs font-semibold text-[#2E8FE6]"
                >
                  {tag}
                  <button
                    type="button"
                    aria-label={`Remove ${tag}`}
                    onClick={() =>
                      setHashtags((h) => h.filter((t) => t !== tag))
                    }
                    className="opacity-60 hover:opacity-100"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              <span className="flex min-w-[140px] flex-1 items-center gap-1">
                <Hash className="size-3.5 text-[#20212A]/30" />
                <input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "," || e.key === " ") {
                      e.preventDefault();
                      addTags(tagInput);
                    } else if (e.key === "Backspace" && !tagInput)
                      setHashtags((h) => h.slice(0, -1));
                  }}
                  onBlur={() => tagInput && addTags(tagInput)}
                  onPaste={(e) => {
                    e.preventDefault();
                    addTags(e.clipboardData.getData("text"));
                  }}
                  placeholder={
                    hashtags.length
                      ? "Add more"
                      : "Type a hashtag and press Enter"
                  }
                  className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[#20212A]/35"
                />
              </span>
            </div>
          </Block>
        </section>

        <MediaSection
          media={media}
          selected={selected}
          onSelect={setSelected}
          onAdd={addMedia}
          onRemove={(i) => {
            setMedia((list) => list.filter((_, n) => n !== i));
            setSelected(0);
          }}
          onEdit={setEditing}
          format={FORMAT_FOR[platforms[0]]}
        />

        {platforms.includes("youtube") && (
          <OptionsSection
            platforms={platforms}
            options={options}
            onChange={setOptions}
          />
        )}

        <section className={cn(card, "space-y-4 p-5 sm:p-6")}>
          <div className="flex items-center gap-2">
            <CalendarClock className="size-5 text-[#2E8FE6]" />
            <h2 className="font-semibold text-[#20212A]">Schedule</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <Block label="Date">
              <input
                type="date"
                value={date}
                min={localDate(new Date())}
                onChange={(e) => setDate(e.target.value)}
                className={cn(inputClass, "h-11")}
              />
            </Block>
            <Block label="Time">
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className={cn(inputClass, "h-11 sm:w-36")}
              />
            </Block>
          </div>
          <Block label="Time zone">
            <select
              value={timeZone}
              onChange={(e) => setTimeZone(e.target.value)}
              className={cn(inputClass, "h-11")}
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </Block>

          {/* What still stops it from being scheduled (drafts can always be saved). */}
          {(problems.length > 0 || !canPublish) && (
            <ul className="space-y-1 rounded-xl bg-[#FFF8E6] px-3 py-2 text-xs text-[#8A5A00]">
              {!canPublish && (
                <li className="flex items-start gap-1.5">
                  <AlertCircle className="mt-px size-3.5 shrink-0" /> To
                  schedule, connect the platform’s account in Settings →
                  Integrations.
                </li>
              )}
              {problems.map((p) => (
                <li key={p} className="flex items-start gap-1.5">
                  <AlertCircle className="mt-px size-3.5 shrink-0" /> {p}
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p
              className="rounded-xl bg-[#FFF4F4] px-3 py-2 text-sm text-[#B42318]"
              role="alert"
            >
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => save("draft")}
              disabled={!!saving}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] disabled:opacity-40"
            >
              {saving === "draft" && (
                <Loader2 className="size-4 animate-spin" />
              )}{" "}
              {editingPost && initial.status === "scheduled"
                ? "Unschedule (keep as draft)"
                : "Save draft"}
            </button>
            <button
              type="button"
              onClick={() => save("scheduled")}
              disabled={
                !!saving ||
                !date ||
                !time ||
                !timeZone ||
                !canPublish ||
                problems.length > 0
              }
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#20212A] px-5 text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(32,33,42,0.7)] transition hover:bg-[#33343f] active:scale-[0.98] disabled:opacity-40"
            >
              {saving === "scheduled" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CalendarClock className="size-4" />
              )}{" "}
              {editingPost && initial.status === "scheduled"
                ? "Save & reschedule"
                : editingPost && initial.status === "failed"
                  ? "Retry: schedule again"
                  : "Schedule Post"}
            </button>
          </div>
        </section>
      </div>

      {/* ---------- live preview ---------- */}
      <aside className="min-w-0 lg:sticky lg:top-[84px] lg:self-start">
        <section className={cn(card, "p-4 sm:p-5")}>
          <div className="mb-4 flex items-center gap-2">
            <h2 className="font-semibold text-[#20212A]">Preview</h2>
            <div className="ml-auto flex gap-1 rounded-xl bg-[#F4F2F9] p-1">
              {platforms.map((p) => {
                const meta = PLATFORM_META[p];
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPreviewPlatform(p)}
                    aria-pressed={previewPlatform === p}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition",
                      previewPlatform === p
                        ? "bg-white shadow-sm"
                        : "text-[#20212A]/50 hover:text-[#20212A]",
                    )}
                    style={
                      previewPlatform === p ? { color: meta.color } : undefined
                    }
                  >
                    <meta.Icon className="size-3.5" /> {meta.label}
                  </button>
                );
              })}
            </div>
          </div>
          <PlatformPreview
            platform={previewPlatform}
            data={{
              title,
              caption,
              hashtags,
              media: current,
              account: accountLabel(previewPlatform),
            }}
          />
        </section>
      </aside>

      <ImageEditor
        media={
          editing !== null && media[editing] && !isVideo(media[editing])
            ? media[editing]
            : null
        }
        onClose={() => setEditing(null)}
        onSaved={(edited) => {
          // The edited image replaces the original in the post, so the preview updates at once.
          setMedia((list) => list.map((m, i) => (i === editing ? edited : m)));
          if (editing !== null) setSelected(editing);
          setEditing(null);
        }}
      />
    </div>
  );
}

function Block({
  label,
  hint,
  hintClass,
  children,
}: {
  label: string;
  hint?: string;
  hintClass?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-[#20212A]">{label}</span>
        {hint && (
          <span className={cn("text-xs text-[#20212A]/45", hintClass)}>
            {hint}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

// ---------- platform options ----------

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl px-1 py-1.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition peer-focus-visible:ring-2 peer-focus-visible:ring-[#E89B00]/50",
          checked ? "bg-[#20212A]" : "bg-[#20212A]/15",
        )}
      >
        <span
          className={cn(
            "size-4 rounded-full bg-white shadow transition",
            checked && "translate-x-4",
          )}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[#20212A]">
          {label}
        </span>
        {hint && (
          <span className="block text-xs text-[#20212A]/45">{hint}</span>
        )}
      </span>
    </label>
  );
}

/** YouTube settings. */
function OptionsSection({
  platforms,
  options,
  onChange,
}: {
  platforms: PostPlatform[];
  options: PostOptions;
  onChange: (o: PostOptions) => void;
}) {
  const youtube = (patch: Partial<PostOptions["youtube"]>) =>
    onChange({ ...options, youtube: { ...options.youtube, ...patch } });
  return (
    <section className={cn(card, "space-y-5 p-5 sm:p-6")}>
      <div className="flex items-center gap-2">
        <Settings2 className="size-5 text-[#7C5CFF]" />
        <h2 className="font-semibold text-[#20212A]">Platform settings</h2>
      </div>
      {platforms.includes("youtube") && (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-semibold text-[#20212A]">
            <PLATFORM_META.youtube.Icon
              className="size-4"
              style={{ color: PLATFORM_META.youtube.color }}
            />{" "}
            YouTube
            <span className="text-xs font-normal text-[#20212A]/45">
              Video and Shorts only (a vertical video under 3 minutes becomes a
              Short)
            </span>
          </p>
          <Block label="Visibility">
            <select
              value={options.youtube.privacyStatus}
              onChange={(e) =>
                youtube({
                  privacyStatus: e.target
                    .value as PostOptions["youtube"]["privacyStatus"],
                })
              }
              className={cn(inputClass, "h-11")}
            >
              {YOUTUBE_PRIVACY.map((v) => (
                <option key={v} value={v}>
                  {v.charAt(0).toUpperCase() + v.slice(1)}
                </option>
              ))}
            </select>
          </Block>
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Toggle
              label="Notify subscribers"
              checked={options.youtube.notifySubscribers}
              onChange={(v) => youtube({ notifySubscribers: v })}
            />
            <Toggle
              label="Made for kids"
              checked={options.youtube.madeForKids}
              onChange={(v) => youtube({ madeForKids: v })}
            />
          </div>
        </div>
      )}
    </section>
  );
}

// ---------- images and videos ----------

const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/** Uploads a video straight from the browser to ImageKit, with a token our server signs. */
export async function uploadVideo(file: File): Promise<PostMedia> {
  if (!VIDEO_TYPES.includes(file.type))
    throw new Error("Use an MP4, MOV or WebM video.");
  if (file.size > MAX_VIDEO_BYTES)
    throw new Error("Videos can be up to 500 MB.");
  const authRes = await fetch("/api/media/upload-auth", { method: "POST" });
  const auth = await authRes.json().catch(() => null);
  if (!authRes.ok || !auth?.signature)
    throw new Error(
      typeof auth?.error === "string"
        ? auth.error
        : "Could not start the upload.",
    );
  const form = new FormData();
  form.append("file", file);
  form.append(
    "fileName",
    file.name.replace(/[^\w.-]+/g, "_").slice(0, 120) || "video.mp4",
  );
  form.append("publicKey", auth.publicKey);
  form.append("signature", auth.signature);
  form.append("expire", String(auth.expire));
  form.append("token", auth.token);
  form.append("folder", auth.folder);
  form.append("useUniqueFileName", "true");
  form.append("tags", "post,upload,video");
  const res = await fetch("https://upload.imagekit.io/api/v1/files/upload", {
    method: "POST",
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.url)
    throw new Error(
      typeof data?.message === "string"
        ? `The upload failed: ${data.message}`
        : "The video upload failed.",
    );
  const media: PostMedia = {
    url: data.url,
    fileId: data.fileId ?? null,
    name: data.name ?? file.name,
    kind: "video",
    width: data.width ?? null,
    height: data.height ?? null,
    source: "upload",
    originalUrl: null,
    transformation: null,
  };
  // Show it in the media library too (best effort).
  void fetch("/api/media/library", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media: { url: media.url, fileId: media.fileId, name: media.name, kind: "video", width: media.width, height: media.height } }),
  }).catch(() => {});
  return media;
}

// ---------- images ----------

function MediaSection({
  media,
  selected,
  onSelect,
  onAdd,
  onRemove,
  onEdit,
  format,
}: {
  media: PostMedia[];
  selected: number;
  onSelect: (i: number) => void;
  onAdd: (m: PostMedia) => void;
  onRemove: (i: number) => void;
  onEdit: (i: number) => void;
  format: "portrait" | "story" | "landscape";
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"upload" | "ai">("upload");
  const [prompt, setPrompt] = useState("");
  const [aiFormat, setAiFormat] = useState<
    "square" | "portrait" | "story" | "landscape"
  >(format);
  const [busy, setBusy] = useState<"upload" | "ai" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => setAiFormat(format), [format]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy("upload");
    setError(null);
    try {
      if (file.type.startsWith("video/")) {
        onAdd(await uploadVideo(file));
        return;
      }
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/media/upload", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.media)
        throw new Error(
          typeof data?.error === "string" ? data.error : "The upload failed.",
        );
      onAdd(data.media);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload failed.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const generate = async () => {
    setBusy("ai");
    setError(null);
    try {
      const res = await fetch("/api/media/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, format: aiFormat }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.media)
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : "Image generation failed.",
        );
      onAdd(data.media);
      setPrompt("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Image generation failed.");
    } finally {
      setBusy(null);
    }
  };

  const formats = useMemo(
    () =>
      [
        { v: "square", label: "Square 1:1" },
        { v: "portrait", label: "Portrait 3:4" },
        { v: "story", label: "Story 9:16" },
        { v: "landscape", label: "Wide 16:9" },
      ] as const,
    [],
  );

  return (
    <section className={cn(card, "space-y-4 p-5 sm:p-6")}>
      <div className="flex items-center gap-2">
        <ImagePlus className="size-5 text-[#E89B00]" />
        <h2 className="font-semibold text-[#20212A]">Images &amp; video</h2>
        <div className="ml-auto flex gap-1 rounded-xl bg-[#F4F2F9] p-1">
          {(
            [
              { v: "upload", label: "Upload", Icon: Upload },
              { v: "ai", label: "Generate with AI", Icon: Sparkles },
            ] as const
          ).map(({ v, label, Icon }) => (
            <button
              key={v}
              type="button"
              onClick={() => setMode(v)}
              aria-pressed={mode === v}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition",
                mode === v
                  ? "bg-white text-[#E89B00] shadow-sm"
                  : "text-[#20212A]/50 hover:text-[#20212A]",
              )}
            >
              <Icon className="size-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      {mode === "upload" ? (
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            upload(e.dataTransfer.files[0]);
          }}
          disabled={!!busy}
          className={cn(
            "flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition",
            dragging
              ? "border-[#E89B00] bg-[#FFF4D9]"
              : "border-[#20212A]/12 bg-[#FAF9FD] hover:border-[#E89B00]/60",
          )}
        >
          {busy === "upload" ? (
            <Loader2 className="size-6 animate-spin text-[#E89B00]" />
          ) : (
            <Upload className="size-6 text-[#20212A]/35" />
          )}
          <span className="text-sm font-semibold text-[#20212A]">
            {busy === "upload"
              ? "Uploading…"
              : "Drop an image or video here, or click to choose"}
          </span>
          <span className="text-xs text-[#20212A]/45">
            Images: JPG, PNG, WebP or GIF, up to 15 MB · Video: MP4, MOV or
            WebM, up to 500 MB
          </span>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/quicktime,video/webm"
            className="hidden"
            onChange={(e) => upload(e.target.files?.[0])}
          />
        </button>
      ) : (
        <div className="space-y-2.5 rounded-2xl bg-[#FAF9FD] p-3 ring-1 ring-[#20212A]/[0.05]">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            placeholder="Describe the image: subject, style, colors, lighting, mood. e.g. A creamy oat latte on a marble counter, morning light, minimal, warm tones"
            className={cn(inputClass, "resize-none bg-white py-2.5")}
          />
          <div className="flex flex-wrap items-center gap-2">
            {formats.map((f) => (
              <button
                key={f.v}
                type="button"
                onClick={() => setAiFormat(f.v)}
                aria-pressed={aiFormat === f.v}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition",
                  aiFormat === f.v
                    ? "bg-[#FFF4D9] text-[#B87A00] ring-[#E89B00]"
                    : "bg-white text-[#20212A]/60 ring-[#20212A]/10",
                )}
              >
                {f.label}
              </button>
            ))}
            <button
              type="button"
              onClick={generate}
              disabled={!!busy || prompt.trim().length < 3}
              className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#E89B00] px-3.5 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
            >
              {busy === "ai" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Sparkles className="size-4" />
              )}{" "}
              {busy === "ai" ? "Generating…" : "Generate"}
            </button>
          </div>
          <p className="text-[11px] text-[#20212A]/45">
            Made with Gemini (or ImageKit AI), stored on ImageKit. Takes about
            10–30 seconds.
          </p>
        </div>
      )}

      {error && (
        <p
          className="rounded-xl bg-[#FFF4F4] px-3 py-2 text-sm text-[#B42318]"
          role="alert"
        >
          {error}
        </p>
      )}

      {media.length > 0 && (
        <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
          {media.map((m, i) => (
            <li key={`${m.url}-${i}`} className="group relative">
              <button
                type="button"
                onClick={() => onSelect(i)}
                aria-pressed={i === selected}
                aria-label={`Show ${m.name} in the preview`}
                className={cn(
                  "block aspect-square w-full overflow-hidden rounded-xl ring-2 transition",
                  i === selected
                    ? "ring-[#E89B00]"
                    : "ring-transparent hover:ring-[#20212A]/15",
                )}
              >
                <MediaThumb media={m} width={240} className="size-full" />
              </button>
              {m.source !== "upload" && (
                <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  {m.source === "edited" ? "Edited" : "AI"}
                </span>
              )}
              <span className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                {!isVideo(m) && (
                  <button
                    type="button"
                    onClick={() => onEdit(i)}
                    aria-label="Edit image"
                    className="flex size-7 items-center justify-center rounded-lg bg-white/95 text-[#20212A] shadow hover:text-[#E89B00]"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onRemove(i)}
                  aria-label="Remove image"
                  className="flex size-7 items-center justify-center rounded-lg bg-white/95 text-[#20212A] shadow hover:text-[#B42318]"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {media[selected] && !isVideo(media[selected]) && (
        <button
          type="button"
          onClick={() => onEdit(selected)}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-semibold text-[#20212A] transition hover:border-[#E89B00] hover:text-[#B87A00]"
        >
          <Pencil className="size-4" /> Edit image
        </button>
      )}
    </section>
  );
}
