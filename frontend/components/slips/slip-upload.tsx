"use client";

import { Camera, FileUp, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useCreateSlip } from "@/frontend/queries/slips";
import { attachmentKind, MAX_ATTACHMENT_BYTES, normalizeVehicle } from "@/shared/slips";

/**
 * Upload a photo or PDF of a paper loading slip. It goes to the admin, who
 * types in the tiles and finalizes it. No stock changes until then.
 */
export function SlipUpload({ area }: { area: "admin" | "staff" }) {
  const router = useRouter();
  const toast = useToast();
  const create = useCreateSlip();
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFileState] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  // The preview URL is made when a file is chosen; the old one is released when it changes.
  function setFile(f: File | null) {
    setPreview(f && attachmentKind(f.type) === "image" ? URL.createObjectURL(f) : null);
    setFileState(f);
  }
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const [customerName, setCustomerName] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  function choose(f: File | undefined) {
    setError(null);
    if (!f) return;
    if (!attachmentKind(f.type)) return setError("Choose a photo (JPG, PNG, WebP) or a PDF.");
    if (f.size > MAX_ATTACHMENT_BYTES) return setError("The file is larger than 10 MB.");
    setFile(f);
  }

  async function send() {
    setError(null);
    if (!file) return setError("Take a photo or choose a file first.");
    try {
      const res = await create.mutateAsync({
        items: [],
        submit: true,
        file,
        customerName: customerName.trim(),
        vehicleNo: normalizeVehicle(vehicleNo),
        notes: notes.trim(),
      });
      toast.success(`Slip ${res.slip_no} sent to the admin.`);
      router.replace(`/${area}/slips/${res.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload the slip.");
    }
  }

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <Card className="flex flex-col gap-4 p-4">
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" aria-hidden tabIndex={-1} onChange={(e) => choose(e.target.files?.[0])} />
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="sr-only" aria-hidden tabIndex={-1} onChange={(e) => choose(e.target.files?.[0])} />
        {file ? (
          <div className="flex flex-col gap-3">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview of a file not yet uploaded
              <img src={preview} alt="Slip preview" className="max-h-96 w-full rounded-control border border-border object-contain" />
            ) : (
              <p className="rounded-control border border-border p-4">📄 {file.name}</p>
            )}
            <Button variant="outline" className="self-start" onClick={() => setFile(null)}>
              <X className="size-4" aria-hidden /> Choose a different file
            </Button>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Button size="lg" className="h-20 text-lg" onClick={() => cameraRef.current?.click()}>
              <Camera className="size-6" aria-hidden /> Take a photo
            </Button>
            <Button size="lg" variant="outline" className="h-20 text-lg" onClick={() => fileRef.current?.click()}>
              <FileUp className="size-6" aria-hidden /> Choose photo or PDF
            </Button>
          </div>
        )}
        <p className="text-sm text-muted">Photo or PDF, up to 10 MB.</p>
      </Card>

      <Card className="grid gap-4 p-4 sm:grid-cols-2">
        <Field id="up-customer" label="Customer name (optional)">
          <Input id="up-customer" className="h-12 text-base" maxLength={80} value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
        </Field>
        <Field id="up-vehicle" label="Vehicle number (optional)">
          <Input id="up-vehicle" className="h-12 text-base uppercase" maxLength={20} value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Field id="up-notes" label="Notes (optional)">
            <Textarea id="up-notes" className="text-base" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </Card>

      {error && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-danger">
          {error}
        </p>
      )}
      <Button size="lg" className="self-start" loading={create.isPending} disabled={!file} onClick={() => void send()}>
        Send to admin
      </Button>
    </div>
  );
}
