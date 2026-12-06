"use client";

import { ImageOff } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { ImageLightbox } from "@/frontend/components/ui/image-lightbox";
import { cn } from "@/frontend/lib/cn";

interface ProductThumbProps {
  src: string | null;
  alt: string;
  className?: string;
  /** Full-size picture: when given, a tap opens it in a full-screen viewer. */
  zoomSrc?: string | null;
  /** Caption for the viewer (e.g. the tile code). */
  zoomCaption?: string;
}

/**
 * Small product photo, shown whole (object-contain — never cropped). Images
 * are already resized to WebP thumbnails at upload time, so Next's optimiser
 * is bypassed (`unoptimized`). Falls back to a placeholder if the image
 * can't load (e.g. offline).
 */
export function ProductThumb({ src, alt, className, zoomSrc, zoomCaption }: ProductThumbProps) {
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  const box = cn("relative size-14 shrink-0 overflow-hidden rounded-control bg-surface-muted", className);
  const picture =
    src && !failed ? (
      <Image src={src} alt={alt} fill sizes="112px" unoptimized className="object-contain" loading="lazy" onError={() => setFailed(true)} />
    ) : (
      <ImageOff className="absolute inset-0 m-auto size-5 text-muted" aria-hidden />
    );

  if (!zoomSrc || !src || failed) return <div className={box}>{picture}</div>;
  const label = `Show the full photo${zoomCaption ? ` of ${zoomCaption}` : ""}`;
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          setZoom(true);
        }}
        aria-label={label}
        title={label}
        className={cn(box, "cursor-zoom-in hover:ring-2 hover:ring-primary focus-visible:outline-2 focus-visible:outline-ring")}
      >
        {picture}
      </button>
      <ImageLightbox open={zoom} onClose={() => setZoom(false)} src={zoomSrc} alt={alt || zoomCaption || "Product photo"} caption={zoomCaption} />
    </>
  );
}
