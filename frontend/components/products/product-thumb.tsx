"use client";

import { ImageOff } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { ImageLightbox } from "@/frontend/components/ui/image-lightbox";
import { useInView } from "@/frontend/hooks/use-in-view";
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

function ThumbImage({ src, alt, onError }: { src: string; alt: string; onError: () => void }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes="112px"
      unoptimized
      loading="lazy"
      decoding="async"
      onLoad={() => setLoaded(true)}
      onError={onError}
      className={cn("object-contain transition-opacity duration-200", loaded ? "opacity-100" : "opacity-0")}
    />
  );
}

/**
 * Small product photo, shown whole (object-contain — never cropped). Only
 * mounts and fetches the thumbnail once it enters/nears the visible viewport
 * so text and stock details paint first.
 */
export function ProductThumb({ src, alt, className, zoomSrc, zoomCaption }: ProductThumbProps) {
  const [ref, inView] = useInView<HTMLDivElement>("100px");
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  const failed = Boolean(src && failedSrc === src);
  const box = cn("relative size-14 shrink-0 overflow-hidden rounded-control bg-surface-muted", className);

  const picture =
    src && !failed ? (
      inView ? (
        <ThumbImage key={src} src={src} alt={alt} onError={() => setFailedSrc(src)} />
      ) : (
        <span className="absolute inset-0 block bg-surface-muted" aria-hidden />
      )
    ) : (
      <ImageOff className="absolute inset-0 m-auto size-5 text-muted" aria-hidden />
    );

  if (!zoomSrc || !src || failed) {
    return (
      <div ref={ref} className={box}>
        {picture}
      </div>
    );
  }
  const label = `Show the full photo${zoomCaption ? ` of ${zoomCaption}` : ""}`;
  return (
    <div ref={ref} className="shrink-0">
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
    </div>
  );
}
