"use client";

import { ImagePlus, Star, Trash2 } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Spinner } from "@/frontend/components/ui/spinner";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { ACCEPTED_IMAGE_TYPES, uploadProductImage, type UploadStage } from "@/frontend/lib/product-images";
import { useDeleteImage, useInvalidateProducts, useSetPrimaryImage } from "@/frontend/queries/products";
import { MAX_PRODUCT_IMAGES, type Product, type ProductImage } from "@/shared/products";

const STAGE_LABEL: Record<UploadStage, string> = {
  resizing: "Preparing",
  uploading: "Uploading",
  saving: "Saving",
};

export function ImageManager({ product }: { product: Product }) {
  const toast = useToast();
  const online = useOnlineStatus();
  const setPrimary = useSetPrimaryImage(product.id);
  const remove = useDeleteImage(product.id);
  const invalidate = useInvalidateProducts();
  const [uploads, setUploads] = useState<Array<{ name: string; stage: UploadStage }>>([]);
  const [preview, setPreview] = useState<ProductImage | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ProductImage | null>(null);

  const remaining = MAX_PRODUCT_IMAGES - product.images.length;

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    const files = Array.from(list).slice(0, remaining);
    if (list.length > remaining) toast.info(`Only ${remaining} more image(s) can be added.`);
    for (const file of files) {
      setUploads((u) => [...u, { name: file.name, stage: "resizing" }]);
      try {
        await uploadProductImage(product.id, file, (stage) =>
          setUploads((u) => u.map((x) => (x.name === file.name ? { ...x, stage } : x))),
        );
      } catch (error) {
        toast.error(error instanceof Error ? error.message : `Could not upload ${file.name}.`);
      } finally {
        setUploads((u) => u.filter((x) => x.name !== file.name));
      }
    }
    await invalidate(product.id);
  }

  async function makePrimary(image: ProductImage) {
    try {
      await setPrimary.mutateAsync(image.id);
      toast.success("Main photo updated.");
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not update the main photo.");
    }
  }

  async function doDelete(image: ProductImage) {
    try {
      await remove.mutateAsync(image.id);
      toast.success("Photo removed.");
      setConfirmDelete(null);
      setPreview(null);
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not remove the photo.");
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle>Photos</CardTitle>
          <CardDescription>
            {product.images.length} of {MAX_PRODUCT_IMAGES}. The starred photo is shown in lists.
          </CardDescription>
        </div>
        <label
          aria-disabled={!online || remaining <= 0}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted focus-within:outline-2 focus-within:outline-ring aria-disabled:pointer-events-none aria-disabled:opacity-50"
        >
          <ImagePlus className="size-4" aria-hidden /> Add photos
          <input
            type="file"
            accept={ACCEPTED_IMAGE_TYPES.join(",")}
            multiple
            disabled={!online || remaining <= 0}
            className="sr-only"
            onChange={(e) => {
              void onFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </CardHeader>
      <CardContent>
        {product.images.length === 0 && uploads.length === 0 ? (
          <p className="text-sm text-muted">No photos yet.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {product.images.map((img) => (
              <li key={img.id} className="relative">
                <button
                  type="button"
                  onClick={() => setPreview(img)}
                  className="relative block aspect-square w-full overflow-hidden rounded-control bg-surface-muted focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label={`Preview photo${img.isPrimary ? " (main)" : ""}`}
                >
                  <Image src={img.thumbUrl} alt="" fill sizes="160px" unoptimized className="object-cover" />
                </button>
                {img.isPrimary && (
                  <Badge tone="info" className="pointer-events-none absolute top-1 left-1">
                    <Star className="size-3 fill-current" aria-hidden /> Main
                  </Badge>
                )}
              </li>
            ))}
            {uploads.map((u) => (
              <li
                key={u.name}
                className="flex aspect-square flex-col items-center justify-center gap-2 rounded-control bg-surface-muted text-xs text-muted"
              >
                <Spinner className="size-5" label={`${STAGE_LABEL[u.stage]} ${u.name}`} />
                {STAGE_LABEL[u.stage]}…
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <Dialog
        open={preview !== null}
        onClose={() => setPreview(null)}
        title="Photo"
        className="sm:max-w-2xl"
        footer={
          preview && (
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(preview)} disabled={!online}>
                <Trash2 className="size-4" aria-hidden /> Remove
              </Button>
              {!preview.isPrimary && (
                <Button variant="outline" onClick={() => makePrimary(preview).then(() => setPreview(null))} loading={setPrimary.isPending} disabled={!online}>
                  <Star className="size-4" aria-hidden /> Make main photo
                </Button>
              )}
            </>
          )
        }
      >
        {preview && (
          <div className="relative mx-auto w-full" style={{ aspectRatio: `${preview.width} / ${preview.height}` }}>
            <Image src={preview.url} alt={`${product.name} photo`} fill sizes="(max-width: 640px) 100vw, 640px" unoptimized className="rounded-control object-contain" />
          </div>
        )}
      </Dialog>

      <Dialog
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        dismissible={!remove.isPending}
        title="Remove this photo?"
        description="The photo file is deleted and can't be recovered."
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmDelete(null)} disabled={remove.isPending}>
              Cancel
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => confirmDelete && doDelete(confirmDelete)}>
              Remove photo
            </Button>
          </>
        }
      />
    </Card>
  );
}
