"use client";

import { ChevronLeft, ChevronRight, ExternalLink, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/frontend/lib/cn";

export interface LightboxImage {
  src: string;
  alt: string;
}

interface ImageLightboxProps {
  open: boolean;
  onClose: () => void;
  /** One picture … */
  src?: string;
  alt?: string;
  /** … or several, browsed with the arrows (← → keys too). */
  images?: LightboxImage[];
  startIndex?: number;
  /** Shown above the picture, e.g. the tile code or slip number. */
  caption?: string;
}

/**
 * Full-screen picture viewer. The whole image is shown (object-contain,
 * proportions kept); "Actual size" shows it at full size, scrollable in
 * both directions. Escape, the close button or a click on the backdrop
 * closes it.
 */
export function ImageLightbox({ open, src, alt, images, startIndex = 0, ...rest }: ImageLightboxProps) {
  if (!open || typeof document === "undefined") return null;
  const list = images?.length ? images : src ? [{ src, alt: alt ?? "" }] : [];
  if (!list.length) return null;
  // Mounted only while open, so zoom and position start fresh every time.
  return createPortal(<Viewer images={list} startIndex={Math.min(startIndex, list.length - 1)} {...rest} />, document.body);
}

function Viewer({ onClose, images, startIndex, caption }: { onClose: () => void; images: LightboxImage[]; startIndex: number; caption?: string }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const [zoomed, setZoomed] = useState(false);
  const [index, setIndex] = useState(startIndex);
  const many = images.length > 1;
  const current = images[index] ?? images[0]!;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  function go(step: number) {
    setZoomed(false);
    setIndex((i) => (i + step + images.length) % images.length);
  }
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === "ArrowRight") goRef.current(1);
      else if (e.key === "ArrowLeft") goRef.current(-1);
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, []);

  const title = `${caption ?? current.alt}${many ? ` · ${index + 1} of ${images.length}` : ""}`;
  const toolButton = "inline-flex h-11 items-center gap-2 rounded-control px-3 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white";
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[60] flex flex-col bg-black/90">
      <div className="flex items-center justify-between gap-3 px-3 py-2 text-white">
        <p className="min-w-0 truncate font-medium" aria-live="polite">
          {title}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => setZoomed((z) => !z)} className={toolButton}>
            {zoomed ? <ZoomOut className="size-5" aria-hidden /> : <ZoomIn className="size-5" aria-hidden />}
            <span className="hidden sm:inline">{zoomed ? "Fit to screen" : "Actual size"}</span>
            <span className="sr-only sm:hidden">{zoomed ? "Fit to screen" : "Actual size"}</span>
          </button>
          <a href={current.src} target="_blank" rel="noreferrer" className={toolButton}>
            <ExternalLink className="size-5" aria-hidden />
            <span className="hidden sm:inline">Open</span>
            <span className="sr-only sm:hidden">Open in new tab</span>
          </a>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close picture" className={cn(toolButton, "w-11 justify-center px-0")}>
            <X className="size-6" aria-hidden />
          </button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          className={cn("absolute inset-0 overscroll-contain", zoomed ? "overflow-auto" : "flex items-center justify-center overflow-hidden p-2 sm:p-4")}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- any source (public product photo or signed slip URL), shown at its natural proportions */}
          <img
            key={current.src}
            src={current.src}
            alt={current.alt}
            onClick={() => setZoomed((z) => !z)}
            className={cn(zoomed ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain")}
          />
        </div>
        {many && (
          <>
            <button
              type="button"
              onClick={() => go(-1)}
              aria-label="Previous picture"
              className="absolute top-1/2 left-2 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white"
            >
              <ChevronLeft className="size-7" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              aria-label="Next picture"
              className="absolute top-1/2 right-2 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white"
            >
              <ChevronRight className="size-7" aria-hidden />
            </button>
          </>
        )}
      </div>
      {many && (
        <div className="flex shrink-0 justify-center gap-2 overflow-x-auto px-3 py-2">
          {images.map((img, i) => (
            <button
              key={img.src}
              type="button"
              onClick={() => {
                setZoomed(false);
                setIndex(i);
              }}
              aria-label={`Picture ${i + 1}`}
              aria-current={i === index ? "true" : undefined}
              className={cn("size-14 shrink-0 overflow-hidden rounded-control border-2 bg-black", i === index ? "border-white" : "border-transparent opacity-60 hover:opacity-100")}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- thumbnail strip of the same pictures */}
              <img src={img.src} alt="" className="size-full object-contain" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
