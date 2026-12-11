"use client";

import {
  AlertTriangle,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Input } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import {
  MASTER_SCREENS,
  type MasterScreenConfig,
} from "@/frontend/config/master-data-screens";
import {
  fetchMasterDeleteImpact,
  useDeleteMaster,
  useMasterList,
  useUpdateMaster,
  type MasterDeleteImpact,
} from "@/frontend/queries/master-data";
import type { MasterRecord, MasterType } from "@/shared/master-data";
import { cn } from "@/frontend/lib/cn";
import { normalizeText } from "@/shared/normalize";
import { MasterFormDialog } from "@/frontend/components/master-data/master-form-dialog";

type StatusFilter = "active" | "inactive" | "all";

export function MasterDataManager({ type }: { type: MasterType }) {
  // Generic over T at runtime; narrow the config to the selected type.
  const config = MASTER_SCREENS[type] as unknown as MasterScreenConfig;
  const online = useOnlineStatus();
  const toast = useToast();

  const list = useMasterList(type);
  // console.log("MasterDataManager render", { type, list, online });
  const update = useUpdateMaster(type);
  const del = useDeleteMaster(type);

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [status, setStatus] = useState<StatusFilter>("active");
  const [editing, setEditing] = useState<MasterRecord | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [confirming, setConfirming] = useState<MasterRecord | null>(null);
  const [deleting, setDeleting] = useState<MasterRecord | null>(null);
  const [impact, setImpact] = useState<MasterDeleteImpact | null>(null);

  const rows = useMemo(() => {
    const term = normalizeText(deferredSearch);
    return (list.data ?? []).filter(
      (r) =>
        (status === "all" || r.status === status) &&
        (!term || normalizeText(config.searchText(r as never)).includes(term)),
    );
  }, [list.data, deferredSearch, status, config]);

  const counts = useMemo(() => {
    const data = list.data ?? [];
    const active = data.filter((r) => r.status === "active").length;
    return { active, inactive: data.length - active, all: data.length };
  }, [list.data]);

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }
  function openEdit(row: MasterRecord) {
    setEditing(row);
    setFormOpen(true);
  }

  async function toggleStatus(row: MasterRecord) {
    const next = row.status === "active" ? "inactive" : "active";
    try {
      await update.mutateAsync({ id: row.id, patch: { status: next } });
      toast.success(
        `${config.title(row as never)} ${next === "active" ? "reactivated" : "deactivated"}.`,
      );
      setConfirming(null);
    } catch (error) {
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : "Could not update status.",
      );
    }
  }

  function askDelete(row: MasterRecord) {
    setDeleting(row);
    setImpact(null);
    void fetchMasterDeleteImpact(type, row.id)
      .then(setImpact)
      .catch(() => setImpact(null));
  }

  async function runDelete(row: MasterRecord) {
    try {
      await del.mutateAsync(row.id);
      toast.success(`${config.title(row as never)} permanently deleted from database.`);
      setDeleting(null);
      setImpact(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete.");
    }
  }

  const Icon = config.icon;
  const listedFields = config.fields.filter((f) => f.listed);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
            <Icon className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {config.plural}
            </h1>
            <p className="text-sm text-muted">{config.description}</p>
          </div>
        </div>
        <Button
          onClick={openCreate}
          disabled={!online}
          className="w-full sm:w-auto"
        >
          <Plus className="size-4" aria-hidden /> Add{" "}
          {config.singular.toLowerCase()}
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${config.plural.toLowerCase()}`}
            aria-label={`Search ${config.plural.toLowerCase()}`}
            className="pl-9"
          />
        </div>
        <div
          role="radiogroup"
          aria-label="Filter by status"
          className="flex rounded-control border border-border bg-surface p-0.5"
        >
          {(["active", "inactive", "all"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={status === s}
              onClick={() => setStatus(s)}
              className={cn(
                "flex-1 rounded-[calc(var(--radius-control)-2px)] px-3 py-1.5 text-sm font-medium capitalize transition-colors sm:flex-none",
                status === s
                  ? "bg-primary text-primary-foreground"
                  : "text-muted hover:text-foreground",
              )}
            >
              {s} <span className="tabular opacity-75">({counts[s]})</span>
            </button>
          ))}
        </div>
      </div>

      {list.isPending ? (
        <ListSkeleton />
      ) : list.isError ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <AlertTriangle className="size-6 text-danger" aria-hidden />
          <p className="text-sm">
            Could not load {config.plural.toLowerCase()}.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => list.refetch()}
            loading={list.isRefetching}
          >
            <RefreshCw className="size-4" aria-hidden /> Retry
          </Button>
        </Card>
      ) : rows.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted">
          {counts.all === 0
            ? `No ${config.plural.toLowerCase()} yet. Add the first one.`
            : `No ${status === "all" ? "" : status + " "}${config.plural.toLowerCase()}${search.trim() ? " match your search" : ""}.`}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-border">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "font-medium",
                        row.status === "inactive" && "text-muted line-through",
                      )}
                    >
                      {config.title(row as never)}
                    </span>
                    {row.status === "inactive" && <Badge>Inactive</Badge>}
                  </div>
                  {listedFields.length > 0 && (
                    <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
                      {listedFields.map((f) => {
                        const value = (
                          row as unknown as Record<string, unknown>
                        )[f.key];
                        if (
                          value === "" ||
                          value === undefined ||
                          value === null
                        )
                          return null;
                        return (
                          <div key={f.key} className="flex min-w-0 gap-1">
                            <dt>{f.label}:</dt>
                            <dd className="truncate">{String(value)}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openEdit(row)}
                    disabled={!online}
                  >
                    <Pencil className="size-3.5" aria-hidden /> Edit
                  </Button>
                  {row.status === "active" ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirming(row)}
                      disabled={!online}
                    >
                      <PowerOff className="size-3.5" aria-hidden /> Deactivate
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleStatus(row)}
                      disabled={!online || update.isPending}
                    >
                      <Power className="size-3.5" aria-hidden /> Reactivate
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-danger"
                    onClick={() => askDelete(row)}
                    disabled={!online}
                  >
                    <Trash2 className="size-3.5" aria-hidden /> Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <MasterFormDialog
        config={config}
        open={formOpen}
        record={editing}
        onClose={() => setFormOpen(false)}
      />

      <Dialog
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        dismissible={!update.isPending}
        title={`Deactivate ${config.singular.toLowerCase()}?`}
        description={
          confirming
            ? `"${config.title(confirming as never)}" will be hidden from selection lists. Existing records that use it are not changed, and you can reactivate it at any time.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setConfirming(null)}
              disabled={update.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={update.isPending}
              disabled={!online}
              onClick={() => confirming && toggleStatus(confirming)}
            >
              Deactivate
            </Button>
          </>
        }
      />

      <Dialog
        open={deleting !== null}
        onClose={() => {
          setDeleting(null);
          setImpact(null);
        }}
        dismissible={!del.isPending}
        title={deleting ? `Permanently delete ${config.title(deleting as never)}?` : ""}
        description={
          deleting
            ? type === "categories"
              ? impact && impact.products > 0
                ? `This permanently deletes this category from the database. ${impact.products} ${impact.products === 1 ? "tile" : "tiles"} in this category will remain and become uncategorized.`
                : "This permanently deletes this category from the database. This cannot be undone."
              : type === "godowns"
                ? impact && (impact.stockRows > 0 || impact.slipLines > 0)
                  ? `Warning: this godown has ${impact.stockRows} stock entries and ${impact.slipLines} slip lines. Permanently deleting it removes the godown and its stock/history records from the database.`
                  : "This permanently deletes this godown and any history records for it from the database. This cannot be undone."
                : impact && impact.products > 0
                  ? `Warning: ${impact.products} ${impact.products === 1 ? "tile uses" : "tiles use"} this ${config.singular.toLowerCase()}. Permanently deleting it will also permanently delete those tiles and their stock/history from the database.`
                  : `This permanently deletes this ${config.singular.toLowerCase()} from the database. This cannot be undone.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setDeleting(null);
                setImpact(null);
              }}
              disabled={del.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              disabled={!online}
              onClick={() => deleting && void runDelete(deleting)}
            >
              Delete from database
            </Button>
          </>
        }
      />
    </div>
  );
}

function ListSkeleton() {
  return (
    <Card
      className="divide-y divide-border"
      aria-busy="true"
      aria-label="Loading"
    >
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-4">
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-24" />
        </div>
      ))}
    </Card>
  );
}
