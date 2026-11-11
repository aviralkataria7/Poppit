'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { cn } from '@/lib/utils';

// Poppit's confirmation dialog. Use it for every "are you sure?" question: never the browser's
// window.confirm / alert / prompt.
//
//   const [open, setOpen] = useState(false);
//   <button onClick={() => setOpen(true)}>Delete</button>
//   <ConfirmDialog open={open} onOpenChange={setOpen} title="Delete this post?"
//     description="This can’t be undone." confirmLabel="Delete" onConfirm={remove} />

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Keep it',
  tone = 'danger',
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** danger: red confirm button (deleting, cancelling); default: dark. */
  tone?: 'danger' | 'default';
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-[#14151B]/50 backdrop-blur-sm transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <AlertDialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white p-6 shadow-2xl outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
          <AlertDialog.Title className="text-lg font-bold text-[#20212A]">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-[#20212A]/60">{description}</AlertDialog.Description>
          <div className="mt-6 flex justify-end gap-2">
            <AlertDialog.Close className="inline-flex h-10 items-center rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA]">
              {cancelLabel}
            </AlertDialog.Close>
            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                onConfirm();
              }}
              className={cn(
                'inline-flex h-10 items-center rounded-xl px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98]',
                tone === 'danger' ? 'bg-[#B42318]' : 'bg-[#20212A]',
              )}
            >
              {confirmLabel}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
