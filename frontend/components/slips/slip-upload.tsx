"use client";

import { AlertTriangle, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { PhotoPicker } from "@/frontend/components/ui/photo-picker";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { computeSha256Hex } from "@/frontend/lib/slip-media";
import { slipUploadManager } from "@/frontend/lib/slip-upload-manager";
import { buildContentFingerprint, type DuplicateCheckResponse } from "@/shared/slip-uploads";
import {
  MAX_SLIP_FILES,
  MAX_SLIP_IMAGE_RAW_BYTES,
  MAX_SLIP_PDF_BYTES,
  normalizeVehicle,
} from "@/shared/slips";

/**
 * Upload photos (or PDFs) of a paper loading slip into the persistent queue.
 * Files are saved to IndexedDB immediately, compressed/oriented in the
 * background (PDFs stay unmodified), and uploaded via resumable TUS transfers
 * that continue across page navigations, refreshes, and temporary drops.
 */
export function SlipUpload({ area }: { area: "admin" | "staff" }) {
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [duplicateInfo, setDuplicateInfo] = useState<DuplicateCheckResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);

  function handleFilesChange(next: File[]) {
    setFiles(next);
    setDuplicateInfo(null);
    setError(null);
  }

  async function enqueueSlip(allowDuplicate: boolean) {
    if (submitLockRef.current) return;
    setError(null);
    if (!files.length) return setError("Take a photo or choose a file first.");

    const submittedFiles = [...files];
    const submittedCustomer = customerName.trim();
    const submittedVehicle = normalizeVehicle(vehicleNo);
    const submittedNotes = notes.trim();

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      // Online preflight duplicate check before enqueueing (skipped smoothly when offline).
      if (!allowDuplicate && typeof navigator !== "undefined" && navigator.onLine) {
        try {
          const checksums = await Promise.all(submittedFiles.map((f) => computeSha256Hex(f)));
          const fingerprint = buildContentFingerprint(checksums);
          const dup = await slipUploadManager.checkServerDuplicate(fingerprint);
          if (dup.duplicate) {
            setDuplicateInfo(dup);
            return;
          }
        } catch {
          // If preflight check fails due to transient network error, continue enqueueing safely;
          // the background worker & server init_slip_upload still enforce idempotency and duplicate checks.
        }
      }

      await slipUploadManager.enqueue({
        files: submittedFiles,
        customerName: submittedCustomer,
        vehicleNo: normalizeVehicle(submittedVehicle),
        notes: submittedNotes,
        allowDuplicate,
      });

      const submittedSet = new Set(submittedFiles);
      setFiles((prev) => prev.filter((f) => !submittedSet.has(f)));
      setCustomerName((v) => (v.trim() === submittedCustomer ? "" : v));
      setVehicleNo((v) => (normalizeVehicle(v) === normalizeVehicle(submittedVehicle) ? "" : v));
      setNotes((v) => (v.trim() === submittedNotes ? "" : v));
      setDuplicateInfo(null);
      toast.info(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Slip saved locally. Upload will start automatically when internet reconnects."
          : "Slip queued for upload. You can navigate anywhere or add another slip.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue the slip for upload.");
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <Card className="flex flex-col gap-4 p-4">
        <PhotoPicker
          files={files}
          onChange={handleFilesChange}
          max={MAX_SLIP_FILES}
          allowPdf
          maxImageBytes={MAX_SLIP_IMAGE_RAW_BYTES}
          maxPdfBytes={MAX_SLIP_PDF_BYTES}
          onError={setError}
          idPrefix="up"
        />
      </Card>

      <Card className="grid gap-4 p-4 sm:grid-cols-2">
        <Field id="up-customer" label="Customer name (optional)">
          <Input
            id="up-customer"
            className="h-12 text-base"
            maxLength={80}
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
          />
        </Field>
        <Field id="up-vehicle" label="Vehicle number (optional)">
          <Input
            id="up-vehicle"
            className="h-12 text-base uppercase"
            maxLength={20}
            value={vehicleNo}
            onChange={(e) => setVehicleNo(e.target.value)}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field id="up-notes" label="Notes (optional)">
            <Textarea
              id="up-notes"
              className="text-base"
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </div>
      </Card>

      {duplicateInfo?.duplicate && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-control border border-warning/50 bg-warning-soft px-4 py-3 text-sm text-foreground"
        >
          <p className="flex items-start gap-2 font-medium text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              This slip looks identical to <strong>{duplicateInfo.slip_no}</strong> (already {duplicateInfo.status}).
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {duplicateInfo.slip_id && (
              <Link
                href={`/${area}/slips/${duplicateInfo.slip_id}`}
                className="inline-flex h-10 items-center gap-1.5 rounded-control border border-border bg-surface px-4 font-medium text-primary hover:bg-surface-muted"
              >
                <ExternalLink className="size-4" aria-hidden /> Open {duplicateInfo.slip_no}
              </Link>
            )}
            <Button
              size="md"
              variant="primary"
              loading={submitting}
              onClick={() => void enqueueSlip(true)}
            >
              Upload as new slip anyway
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-danger">
          {error}
        </p>
      )}

      <Button
        size="lg"
        className="self-start"
        loading={submitting}
        disabled={!files.length || submitting}
        onClick={() => void enqueueSlip(false)}
      >
        {files.length > 1 ? `Send ${files.length} files to admin` : "Send to admin"}
      </Button>
    </div>
  );
}
