'use client';

import Link from 'next/link';
import { Menu } from '@base-ui/react/menu';
import { Bot, ChevronDown, Clapperboard, PenLine, Plus } from 'lucide-react';

// "Create Post": write one by hand (the post editor), make a video (the Video Studio), or brief the
// AI team (the Master Agent).

export function CreatePostMenu({ className }: { className?: string }) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className={`inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[#20212A] px-4 text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(32,33,42,0.7)] outline-none transition hover:bg-[#33343f] focus-visible:ring-2 focus-visible:ring-[#E89B00] active:scale-[0.98] data-[popup-open]:bg-[#33343f] ${className ?? ''}`}
      >
        <Plus className="size-4" strokeWidth={2.5} /> Create Post <ChevronDown className="size-4 opacity-70" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={8} align="end" className="z-50">
          <Menu.Popup className="w-72 origin-[var(--transform-origin)] rounded-2xl bg-white p-1.5 shadow-[0_18px_40px_-16px_rgba(32,33,42,0.45)] ring-1 ring-[#20212A]/[0.08] outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            <Menu.LinkItem render={<Link href="/dashboard/posts/new" />} className="flex cursor-pointer items-start gap-3 rounded-xl p-2.5 outline-none data-[highlighted]:bg-[#F7F6FA]">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#FFF4D9] text-[#E89B00]">
                <PenLine className="size-4" />
              </span>
              <span>
                <span className="block text-sm font-semibold text-[#20212A]">Create Manually</span>
                <span className="block text-xs text-[#20212A]/50">Write it, add images and schedule it yourself</span>
              </span>
            </Menu.LinkItem>
            <Menu.LinkItem render={<Link href="/dashboard/videos/new" />} className="flex cursor-pointer items-start gap-3 rounded-xl p-2.5 outline-none data-[highlighted]:bg-[#F7F6FA]">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#F3E8FF] text-[#9333EA]">
                <Clapperboard className="size-4" />
              </span>
              <span>
                <span className="block text-sm font-semibold text-[#20212A]">Make a Video</span>
                <span className="block text-xs text-[#20212A]/50">Describe it; the Video Editor storyboards it for you to edit and render</span>
              </span>
            </Menu.LinkItem>
            <Menu.LinkItem render={<Link href="/dashboard/agent?agent=master" />} className="flex cursor-pointer items-start gap-3 rounded-xl p-2.5 outline-none data-[highlighted]:bg-[#F7F6FA]">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#FFECEC] text-[#FF5C5C]">
                <Bot className="size-4" />
              </span>
              <span>
                <span className="block text-sm font-semibold text-[#20212A]">Create Using AI Agent</span>
                <span className="block text-xs text-[#20212A]/50">Tell the Master Agent what you need; its team writes it</span>
              </span>
            </Menu.LinkItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
