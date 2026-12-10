"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Camera, ImagePlus, Star, Trash2 } from "lucide-react";
import Image from "next/image";
import { useRef, useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { ImageLightbox } from "@/frontend/components/ui/image-lightbox";
import { useToast } from "@/frontend/components/ui/toast";
import { inventoryKeys, type ProductRow } from "@/frontend/queries/inventory";
import { addProductPhotos, makeMainProductPhoto, MAX_EXTRA_PRODUCT_PHOTOS, productImageUrl, removeProductPhoto } from "@/frontend/queries/product-photos";
import { attachmentKind, MAX_ATTACHMENT_BYTES } from "@/shared/slips";

/**
 * All photos of a tile: the main one (shown in lists) and up to 8 more.
 * Every photo is shown whole and opens full screen; admins add several at
 * once, remove one, or choose which is the main photo.
 */
export function ProductPhotos({ product: p }: { product: ProductRow }) {
  const toast = useToast();
  const qc = useQueryClient();
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [zoomAt, setZoomAt] = useState<number | null>(null);

  const paths = [...(p.imagePath ? [p.imagePath] : []), ...p.photoPaths];
  const images = paths.map((path, i) => ({ src: productImageUrl(path, "full")!, alt: `${p.tileCode} photo ${i + 1}` }));
  const full = paths.length >= MAX_EXTRA_PRODUCT_PHOTOS + 1;

  async function run(key: string, work: () => Promise<string>) {
    setBusy(key);
    try {
      toast.success(await work());
      await qc.invalidateQueries({ queryKey: inventoryKeys.all });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the photos.");
    } finally {
      setBusy(null);
    }
  }

  function add(list: FileList | null) {
    const files = [...(list ?? [])];
    if (!files.length) return;
    const bad = files.find((f) => attachmentKind(f.type) !== "image" || f.size > MAX_ATTACHMENT_BYTES);
    if (bad) return toast.error(`${bad.name}: choose JPG, PNG or WebP photos up to 10 MB.`);
    void run("add", async () => {
      const n = await addProductPhotos(p.id, files);
      return n < files.length ? `${n} photo${n === 1 ? "" : "s"} added (the limit is ${MAX_EXTRA_PRODUCT_PHOTOS + 1}).` : `${n} photo${n === 1 ? "" : "s"} added.`;
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" aria-hidden tabIndex={-1} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" aria-hidden tabIndex={-1} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      {paths.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label={`Photos of ${p.tileCode}`}>
          {paths.map((path, i) => (
            <li key={path} className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => setZoomAt(i)}
                aria-label={`Show photo ${i + 1} full screen`}
                className="relative aspect-square cursor-zoom-in overflow-hidden rounded-control border border-border bg-surface-muted hover:ring-2 hover:ring-primary focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Image src={productImageUrl(path)!} alt={`${p.tileCode} photo ${i + 1}`} fill sizes="160px" unoptimized loading="lazy" decoding="async" className="object-contain" />
                {i === 0 && <span className="absolute top-1 left-1 rounded bg-black/70 px-1.5 text-xs text-white">Main</span>}
              </button>
              <div className="flex justify-center gap-1">
                {i > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Make photo ${i + 1} the main photo`}
                    title="Make main photo"
                    loading={busy === `main-${path}`}
                    disabled={busy !== null}
                    onClick={() => void run(`main-${path}`, async () => (await makeMainProductPhoto(p.id, path), "Main photo changed."))}
                  >
                    <Star className="size-4" aria-hidden />
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger"
                  aria-label={`Remove photo ${i + 1}`}
                  title="Remove photo"
                  loading={busy === `rm-${path}`}
                  disabled={busy !== null}
                  onClick={() => {
                    if (window.confirm("Remove this photo?")) void run(`rm-${path}`, async () => (await removeProductPhoto(p.id, path), "Photo removed."));
                  }}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-control border border-dashed border-border p-4 text-center text-muted">No photos yet.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="lg" disabled={full || busy !== null} loading={busy === "add"} onClick={() => fileRef.current?.click()}>
          <ImagePlus className="size-5" aria-hidden /> Add photos
        </Button>
        <Button variant="outline" size="lg" disabled={full || busy !== null} onClick={() => cameraRef.current?.click()}>
          <Camera className="size-5" aria-hidden /> Take photo
        </Button>
      </div>
      <p className="text-sm text-muted">
        {paths.length} of {MAX_EXTRA_PRODUCT_PHOTOS + 1} photos. The main photo is shown in lists; tap any photo to see it full screen.
      </p>
      <ImageLightbox open={zoomAt !== null} onClose={() => setZoomAt(null)} images={images} startIndex={zoomAt ?? 0} caption={p.tileCode} />
    </div>
  );
}
