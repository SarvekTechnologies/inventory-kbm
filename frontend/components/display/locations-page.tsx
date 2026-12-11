"use client";

import { MapPin, Pencil, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import { useState } from "react";
import { DisplayHeader } from "@/frontend/components/display/display-shared";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { cn } from "@/frontend/lib/cn";
import {
  locationLabel,
  spotLabel,
  useDeleteDisplayLocation,
  useDisplayLocations,
  useSaveDisplayLocation,
  type DisplayLocation,
  type DisplayLocationInput,
} from "@/frontend/queries/display";

const EMPTY: DisplayLocationInput = { area: "", floor: "", section: "", spot: "", description: "", active: true };

/** Admin: the showroom places that hold display pieces. */
export function DisplayLocationsPage() {
  const toast = useToast();
  const list = useDisplayLocations();
  const save = useSaveDisplayLocation();
  const del = useDeleteDisplayLocation();
  const [editing, setEditing] = useState<DisplayLocation | "new" | null>(null);
  const [deleting, setDeleting] = useState<DisplayLocation | null>(null);
  const [showOff, setShowOff] = useState(false);
  const rows = (list.data ?? []).filter((l) => showOff || l.active);
  const offCount = (list.data ?? []).filter((l) => !l.active).length;

  async function toggle(l: DisplayLocation) {
    try {
      await save.mutateAsync({ id: l.id, values: { ...l, active: !l.active } });
      toast.success(`${locationLabel(l)} ${l.active ? "switched off" : "switched on"}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save.");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <DisplayHeader
        icon={MapPin}
        title="Display locations"
        intro="Places in the showroom where tiles are put on display. Add the area, floor, rack/wall/shelf and exact spot."
        action={
          <Button size="lg" onClick={() => setEditing("new")}>
            <Plus className="size-4" aria-hidden /> Add location
          </Button>
        }
      />
      {offCount > 0 && (
        <label className="flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show switched-off locations ({offCount})
        </label>
      )}

      {list.isPending ? (
        <Skeleton className="h-48" />
      ) : list.isError ? (
        <p role="alert" className="text-danger">
          {list.error.message}
        </p>
      ) : rows.length === 0 ? (
        <Card className="p-8 text-center text-muted">No display locations yet. Add the first one, e.g. &ldquo;Front Display&rdquo;.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-sm text-muted">
              <tr className="border-b border-border">
                <th className="p-3 font-medium">Display area</th>
                <th className="p-3 font-medium">Floor</th>
                <th className="p-3 font-medium">Rack / wall / shelf</th>
                <th className="p-3 font-medium">Exact location</th>
                <th className="p-3 font-medium">Description</th>
                <th className="p-3 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((l) => (
                <tr key={l.id}>
                  <td className={cn("p-3 font-medium", !l.active && "text-muted line-through")}>
                    {l.area} {!l.active && <Badge className="ml-1 no-underline">Off</Badge>}
                  </td>
                  <td className="p-3">{l.floor ?? "—"}</td>
                  <td className="p-3">{l.section ?? "—"}</td>
                  <td className="p-3">{l.spot ?? "—"}</td>
                  <td className="p-3 text-sm text-muted">{l.description ?? ""}</td>
                  <td className="p-3">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(l)} aria-label={`Edit ${locationLabel(l)}`}>
                        <Pencil className="size-4" aria-hidden /> Edit
                      </Button>
                      <Button variant="ghost" size="sm" disabled={save.isPending} onClick={() => void toggle(l)}>
                        {l.active ? <PowerOff className="size-4" aria-hidden /> : <Power className="size-4" aria-hidden />}
                        {l.active ? "Switch off" : "Switch on"}
                      </Button>
                      <Button variant="ghost" size="sm" className="text-danger" onClick={() => setDeleting(l)}>
                        <Trash2 className="size-4" aria-hidden /> Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {editing && (
        <LocationDialog
          key={editing === "new" ? "new" : editing.id}
          location={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        dismissible={!del.isPending}
        title={deleting ? `Permanently delete ${locationLabel(deleting)}?` : ""}
        description="This permanently deletes this display location and its display stock/history records from the database. Return any stock on display to a godown first if you want it back in godown stock."
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={del.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              onClick={async () => {
                if (!deleting) return;
                try {
                  await del.mutateAsync(deleting.id);
                  toast.success(`${locationLabel(deleting)} deleted from database.`);
                  setDeleting(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not delete location.");
                }
              }}
            >
              Delete from database
            </Button>
          </>
        }
      />
    </div>
  );
}

function LocationDialog({ location, onClose }: { location: DisplayLocation | null; onClose: () => void }) {
  const toast = useToast();
  const save = useSaveDisplayLocation();
  const [v, setV] = useState<DisplayLocationInput>(
    location
      ? { ...location, floor: location.floor ?? "", section: location.section ?? "", spot: location.spot ?? "", description: location.description ?? "" }
      : EMPTY,
  );
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<DisplayLocationInput>) => setV((x) => ({ ...x, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!v.area.trim()) return setError("Enter the display area name, e.g. Front Display.");
    try {
      await save.mutateAsync({ id: location?.id, values: v });
      toast.success(`${locationLabel(v)} saved.`);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save.";
      setError(/duplicate|already exists|23505/i.test(msg) ? "This exact location already exists." : msg);
    }
  }

  return (
    <Dialog open onClose={onClose} title={location ? "Edit display location" : "Add display location"} dismissible={!save.isPending}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field id="dl-area" label="Display area name" hint="e.g. Front Display, Ground Floor, Wall Display, Sample Section">
          <Input id="dl-area" className="h-12 text-base" maxLength={60} autoFocus value={v.area} onChange={(e) => set({ area: e.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="dl-floor" label="Floor (optional)">
            <Input id="dl-floor" className="h-12 text-base" maxLength={40} placeholder="e.g. Ground" value={v.floor ?? ""} onChange={(e) => set({ floor: e.target.value })} />
          </Field>
          <Field id="dl-section" label="Rack / wall / section / shelf (optional)">
            <Input id="dl-section" className="h-12 text-base" maxLength={60} placeholder="e.g. Wall 2" value={v.section ?? ""} onChange={(e) => set({ section: e.target.value })} />
          </Field>
        </div>
        <Field id="dl-spot" label="Exact location (optional)">
          <Input id="dl-spot" className="h-12 text-base" maxLength={80} placeholder="e.g. Left panel, shelf 3" value={v.spot ?? ""} onChange={(e) => set({ spot: e.target.value })} />
        </Field>
        <Field id="dl-desc" label="Description (optional)">
          <Input id="dl-desc" className="h-12 text-base" maxLength={300} value={v.description ?? ""} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <p className="text-sm text-muted">Will show as: {v.area.trim() ? `${v.area.trim()} · ${spotLabel(v)}` : "—"}</p>
        {error && (
          <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" size="lg" loading={save.isPending}>
            Save
          </Button>
          <Button type="button" variant="outline" size="lg" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
