/**
 * Full-screen image viewer for the article's cover and content images.
 * Esc or the close button closes it (focus returns to the image that opened
 * it); the arrow keys, the side buttons or a swipe step through the
 * article's images; the caption is the image's alt text.
 */
import { useRef } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

export interface LightboxImage {
  src: string;
  alt: string;
}

export function Lightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: LightboxImage[];
  index: number | null;
  onIndexChange: (i: number) => void;
  onClose: () => void;
}) {
  const open = index != null && !!images[index];
  // Keep showing the last image while the dialog animates out.
  const last = useRef<{ img: LightboxImage; i: number } | null>(null);
  if (open) last.current = { img: images[index]!, i: index };
  const shown = last.current;
  const many = images.length > 1;
  const closeRef = useRef<HTMLButtonElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const step = (d: number) => {
    if (index == null || !many) return;
    onIndexChange((index + d + images.length) % images.length);
  };

  const navBtn =
    'pressable absolute top-1/2 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white/85 ring-1 ring-white/15 backdrop-blur transition-colors duration-150 hover:bg-black/75 hover:text-white';

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop fixed inset-0 z-[70] bg-black/90" />
        <Dialog.Popup
          initialFocus={closeRef}
          aria-label="Image preview"
          className="dialog-popup fixed inset-0 z-[70] flex flex-col outline-none"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              step(1);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              step(-1);
            }
          }}
          onPointerDown={(e) => {
            swipe.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            const s = swipe.current;
            swipe.current = null;
            if (!s || e.pointerType === 'mouse') return;
            const dx = e.clientX - s.x;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - s.y)) step(dx < 0 ? 1 : -1);
          }}
        >
          <Dialog.Title className="sr-only">Image preview</Dialog.Title>
          <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-6">
            <span className="font-mono text-[12px] tabular text-white/60" aria-live="polite">
              {many && shown ? `${shown.i + 1} / ${images.length}` : ''}
            </span>
            <Dialog.Close
              ref={closeRef}
              aria-label="Close image preview"
              className="pressable grid size-10 place-items-center rounded-full bg-black/55 text-white/85 ring-1 ring-white/15 transition-colors duration-150 hover:bg-black/75 hover:text-white"
            >
              <X className="size-5" />
            </Dialog.Close>
          </div>

          {/* Clicking the dark area around the picture closes the viewer. */}
          <div
            className="relative flex min-h-0 flex-1 items-center justify-center px-3 pb-6 pt-3 sm:px-20"
            onClick={(e) => {
              if (e.target === e.currentTarget) onClose();
            }}
          >
            {shown && (
              <figure
                className="flex max-h-full max-w-full flex-col items-center gap-3"
                onClick={(e) => {
                  if (e.target === e.currentTarget) onClose();
                }}
              >
                <img
                  key={shown.img.src}
                  src={shown.img.src}
                  alt={shown.img.alt}
                  className="max-h-[calc(100dvh-9rem)] max-w-full select-none rounded-lg object-contain shadow-[var(--shadow-pop)]"
                  draggable={false}
                />
                {shown.img.alt.trim() && (
                  <figcaption className="max-w-[70ch] text-center text-[14px] leading-relaxed text-white/75">{shown.img.alt}</figcaption>
                )}
              </figure>
            )}
            {many && (
              <>
                <button type="button" aria-label="Previous image" onClick={() => step(-1)} className={`${navBtn} left-2 sm:left-5`}>
                  <ChevronLeft className="size-5" />
                </button>
                <button type="button" aria-label="Next image" onClick={() => step(1)} className={`${navBtn} right-2 sm:right-5`}>
                  <ChevronRight className="size-5" />
                </button>
              </>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
