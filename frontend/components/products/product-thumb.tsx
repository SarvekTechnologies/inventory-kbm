"use client";

import { ImageOff } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { cn } from "@/frontend/lib/cn";

/**
 * Small product photo. Images are already resized to WebP thumbnails at
 * upload time, so Next's optimiser is bypassed (`unoptimized`). Falls back
 * to a placeholder if the image can't load (e.g. offline).
 */
export function ProductThumb({ src, alt, className }: { src: string | null; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={cn("relative size-14 shrink-0 overflow-hidden rounded-control bg-surface-muted", className)}>
      {src && !failed ? (
        <Image src={src} alt={alt} fill sizes="56px" unoptimized className="object-cover" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <ImageOff className="absolute inset-0 m-auto size-5 text-muted" aria-hidden />
      )}
    </div>
  );
}
