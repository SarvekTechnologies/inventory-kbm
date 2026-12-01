"use client";

import { Plus, Send, Trash2, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { cn } from "@/frontend/lib/cn";
import { useSaveSlip } from "@/frontend/queries/slips";
import { formatQuantity } from "@/shared/conversion";
import { MAX_SLIP_LINES, type Slip } from "@/shared/slips";
import { UNIT_LABEL } from "@/shared/units";
import { ProductPicker, type DraftLine } from "./product-picker";

function fromSlip(slip: Slip): DraftLine[] {
  return slip.lines.map((l, i) => ({
    key: `${i}-${l.productId}-${l.godownId}-${l.batchId ?? ""}`,
    productId: l.productId,
    godownId: l.godownId,
    batchId: l.batchId,
    qty: l.entered.qty,
    unit: l.entered.unit,
    productName: l.productName,
    tileCode: l.tileCode,
    godownName: l.godownName,
    batchCode: l.batchCode,
    summary:
      l.entered.unit === l.primaryUnit
        ? ""
        : `= ${formatQuantity(l.qtyMilli, l.primaryUnit)}`,
  }));
}

interface Props {
  slip?: Slip;
  /** "staff" edits own drafts; "admin" corrects a submitted slip. */
  mode: "staff" | "admin";
  onDone?: () => void;
}

export function SlipEditor({ slip, mode, onDone }: Props) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnlineStatus();
  const save = useSaveSlip(slip?.id ?? null);
  const [customerName, setCustomerName] = useState(slip?.customerName ?? "");
  const [vehicleNumber, setVehicleNumber] = useState(slip?.vehicleNumber ?? "");
  const [remarks, setRemarks] = useState(slip?.remarks ?? "");
  const [lines, setLines] = useState<DraftLine[]>(slip ? fromSlip(slip) : []);
  const [problems, setProblems] = useState<Record<number, string>>({});
  const [picking, setPicking] = useState(false);
  const [pendingAction, setPendingAction] = useState<"save" | "submit" | null>(
    null,
  );

  async function persist(submit: boolean) {
    setPendingAction(submit ? "submit" : "save");
    setProblems({});
    try {
      const res = await save.mutateAsync({
        customerName,
        vehicleNumber,
        remarks,
        lines: lines.map(({ productId, godownId, batchId, qty, unit }) => ({
          productId,
          godownId,
          batchId,
          qty,
          unit,
        })),
        submit: mode === "staff" ? submit : undefined,
      });
      if (mode === "admin") {
        toast.success("Slip corrected.");
        console.log("admin slip correction done, calling onDone", { res });
        onDone?.();
      } else {
        toast.success(submit ? "Slip submitted for approval." : "Draft saved.");
        router.replace(`/${mode}/slips/${res.id}`);
        if (slip) onDone?.();
      }
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.code === "invalid-lines" &&
        Array.isArray(error.details)
      ) {
        setProblems(
          Object.fromEntries(
            (error.details as Array<{ index: number; message: string }>).map(
              (p) => [p.index, p.message],
            ),
          ),
        );
      }
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : "Could not save the slip.",
      );
    } finally {
      setPendingAction(null);
    }
  }

  const busy = save.isPending;

  return (
    <div className="flex flex-col gap-5 pb-24">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Truck className="size-4 text-primary" aria-hidden /> Dispatch
            details
          </CardTitle>
          <CardDescription>All optional.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field id="slip-customer" label="Customer name">
            <Input
              id="slip-customer"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              maxLength={80}
            />
          </Field>
          <Field id="slip-vehicle" label="Vehicle number">
            <Input
              id="slip-vehicle"
              value={vehicleNumber}
              onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
              maxLength={20}
              placeholder="MH12 AB 1234"
            />
          </Field>
          <div className="sm:col-span-2">
            <Field id="slip-remarks" label="Remarks">
              <Textarea
                id="slip-remarks"
                rows={2}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                maxLength={500}
              />
            </Field>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>Products</CardTitle>
            <CardDescription>
              {lines.length} of {MAX_SLIP_LINES} lines
            </CardDescription>
          </div>
          <Button
            size="sm"
            onClick={() => setPicking(true)}
            disabled={lines.length >= MAX_SLIP_LINES}
          >
            <Plus className="size-4" aria-hidden /> Add product
          </Button>
        </CardHeader>
        <CardContent>
          {lines.length === 0 ? (
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="w-full rounded-control border border-dashed border-border py-8 text-sm text-muted hover:bg-surface-muted"
            >
              No products yet — tap to add the first one
            </button>
          ) : (
            <ol className="divide-y divide-border">
              {lines.map((l, i) => (
                <li
                  key={l.key}
                  className={cn(
                    "flex items-start gap-3 py-3",
                    problems[i] && "rounded-control bg-danger-soft px-2",
                  )}
                >
                  <span className="tabular mt-0.5 w-5 shrink-0 text-xs text-muted">
                    {i + 1}.
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {l.productName}
                    </p>
                    <p className="truncate text-xs text-muted">
                      <span className="font-mono">{l.tileCode}</span> ·{" "}
                      {l.godownName} ·{" "}
                      {l.batchCode ? `Batch ${l.batchCode}` : "No batch"}
                    </p>
                    {problems[i] && (
                      <p className="mt-1 text-xs text-danger">{problems[i]}</p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tabular text-sm font-semibold">
                      {l.qty} {UNIT_LABEL[l.unit].many}
                    </p>
                    {l.summary && (
                      <p className="tabular text-xs text-muted">{l.summary}</p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="-my-1 size-8"
                    aria-label={`Remove ${l.productName}`}
                    onClick={() => {
                      setLines(lines.filter((x) => x.key !== l.key));
                      setProblems({});
                    }}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/95 px-4 py-3 backdrop-blur lg:left-56">
        <div className="mx-auto flex max-w-5xl flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          {!online && (
            <p className="text-sm text-danger sm:mr-auto">
              Offline — slips can&apos;t be saved until you reconnect.
            </p>
          )}
          {mode === "staff" ? (
            <>
              <Button
                variant="outline"
                onClick={() => persist(false)}
                loading={pendingAction === "save"}
                disabled={!online || busy}
              >
                Save draft
              </Button>

              <Button
                onClick={() => persist(true)}
                loading={pendingAction === "submit"}
                disabled={!online || busy || lines.length === 0}
              >
                <Send className="size-4" aria-hidden /> Submit
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={onDone} disabled={busy}>
                Cancel
              </Button>
              <Button
                onClick={() => persist(false)}
                loading={busy}
                disabled={!online || lines.length === 0}
              >
                Save correction
              </Button>
            </>
          )}
        </div>
      </div>

      <ProductPicker
        open={picking}
        onClose={() => setPicking(false)}
        onAdd={(line) => {
          setLines((ls) => [...ls, line]);
          setProblems({});
        }}
      />
    </div>
  );
}
