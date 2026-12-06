"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { PhotoPicker } from "@/frontend/components/ui/photo-picker";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useCreateSlip } from "@/frontend/queries/slips";
import { MAX_SLIP_FILES, normalizeVehicle } from "@/shared/slips";

/**
 * Upload photos (or a PDF) of a paper loading slip — several pages are fine.
 * It goes to the admin, who types in the tiles and finalizes it. No stock
 * changes until then.
 */
export function SlipUpload({ area }: { area: "admin" | "staff" }) {
  const router = useRouter();
  const toast = useToast();
  const create = useCreateSlip();
  const [files, setFiles] = useState<File[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setError(null);
    if (!files.length) return setError("Take a photo or choose a file first.");
    try {
      const res = await create.mutateAsync({
        items: [],
        submit: true,
        files,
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
        <PhotoPicker files={files} onChange={setFiles} max={MAX_SLIP_FILES} allowPdf onError={setError} idPrefix="up" />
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
      <Button size="lg" className="self-start" loading={create.isPending} disabled={!files.length} onClick={() => void send()}>
        {files.length > 1 ? `Send ${files.length} files to admin` : "Send to admin"}
      </Button>
    </div>
  );
}
