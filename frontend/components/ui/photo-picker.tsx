"use client";

import { Camera, FileText, FileUp, X } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { Button } from "@/frontend/components/ui/button";
import { attachmentKind, MAX_ATTACHMENT_BYTES } from "@/shared/slips";

interface PhotoPickerProps {
  files: File[];
  onChange: (files: File[]) => void;
  max: number;
  /** Also accept PDF files. */
  allowPdf?: boolean;
  /** Override per-file byte limit for images (defaults to 10 MB). */
  maxImageBytes?: number;
  /** Override per-file byte limit for PDFs (defaults to 10 MB). */
  maxPdfBytes?: number;
  onError: (message: string | null) => void;
  idPrefix: string;
}

/**
 * Pick several photos (camera or files), each shown as a small preview
 * that can be removed. Files stay on the device until the form is sent.
 */
export function PhotoPicker({
  files,
  onChange,
  max,
  allowPdf = false,
  maxImageBytes = MAX_ATTACHMENT_BYTES,
  maxPdfBytes = MAX_ATTACHMENT_BYTES,
  onError,
  idPrefix,
}: PhotoPickerProps) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Preview URLs follow the file list; released when the list changes.
  const previews = useMemo(() => {
    const next = new Map<File, string>();
    for (const f of files) if (attachmentKind(f.type, f.name) === "image") next.set(f, URL.createObjectURL(f));
    return next;
  }, [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  function add(list: FileList | null) {
    onError(null);
    if (!list?.length) return;
    const chosen = [...list];
    const room = max - files.length;
    const ok: File[] = [];
    for (const f of chosen) {
      const kind = attachmentKind(f.type, f.name);
      if (!kind || (kind === "pdf" && !allowPdf)) return onError(allowPdf ? "Choose photos (JPG, PNG, WebP) or PDFs." : "Choose photos (JPG, PNG or WebP).");
      const limit = kind === "pdf" ? maxPdfBytes : maxImageBytes;
      if (f.size > limit) {
        const limitMb = Math.round(limit / (1024 * 1024));
        return onError(`${f.name} is larger than ${limitMb} MB.`);
      }
      ok.push(f);
    }
    if (ok.length > room) onError(`You can add at most ${max} files. The first ${Math.max(room, 0)} were added.`);
    if (room > 0) onChange([...files, ...ok.slice(0, room)]);
  }

  const full = files.length >= max;
  return (
    <div className="flex flex-col gap-3">
      <input
        ref={cameraRef}
        id={`${idPrefix}-camera`}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={fileRef}
        id={`${idPrefix}-files`}
        type="file"
        multiple
        accept={allowPdf ? "image/jpeg,image/png,image/webp,application/pdf" : "image/jpeg,image/png,image/webp"}
        className="sr-only"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      {files.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label="Chosen files">
          {files.map((f, i) => {
            const url = previews.get(f);
            return (
              <li key={`${f.name}-${f.size}-${f.lastModified}-${i}`} className="relative aspect-square overflow-hidden rounded-control border border-border bg-surface-muted">
                {url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local preview of a file not yet uploaded
                  <img src={url} alt={`Photo ${i + 1}`} className="size-full object-contain" />
                ) : (
                  <span className="flex size-full flex-col items-center justify-center gap-1 p-2 text-center text-xs break-all text-muted">
                    <FileText className="size-6" aria-hidden />
                    {f.name}
                  </span>
                )}
                {i === 0 && files.length > 1 && <span className="absolute top-1 left-1 rounded bg-black/70 px-1.5 text-xs text-white">1st</span>}
                <button
                  type="button"
                  onClick={() => onChange(files.filter((_, j) => j !== i))}
                  aria-label={`Remove file ${i + 1}`}
                  className="absolute top-1 right-1 flex size-8 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black focus-visible:outline-2 focus-visible:outline-white"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Button size="lg" className={files.length ? "h-14" : "h-20 text-lg"} disabled={full} onClick={() => cameraRef.current?.click()}>
          <Camera className="size-6" aria-hidden /> {files.length ? "Take another photo" : "Take a photo"}
        </Button>
        <Button size="lg" variant="outline" className={files.length ? "h-14" : "h-20 text-lg"} disabled={full} onClick={() => fileRef.current?.click()}>
          <FileUp className="size-6" aria-hidden /> {allowPdf ? "Choose photos or PDF" : "Choose photos"}
        </Button>
      </div>
      <p className="text-sm text-muted">
        {files.length} of {max} added · {allowPdf ? "photos or PDF" : "photos"}, up to{" "}
        {Math.round(Math.max(maxImageBytes, allowPdf ? maxPdfBytes : 0) / (1024 * 1024))} MB each.
      </p>
    </div>
  );
}
