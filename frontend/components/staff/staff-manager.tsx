"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  Copy,
  KeyRound,
  Pencil,
  Plus,
  Power,
  PowerOff,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { cn } from "@/frontend/lib/cn";
import {
  useCreateStaff,
  useDeleteStaff,
  useResetPassword,
  useStaffList,
  useUpdateStaff,
} from "@/frontend/queries/staff";
import { normalizeText } from "@/shared/inventory-upload";
import { ROLE_LABEL } from "@/shared/roles";
import {
  staffCreateInput,
  type StaffCreateInput,
  type StaffMember,
} from "@/shared/staff";

const EMPTY: StaffCreateInput = {
  fullName: "",
  login: "",
  phone: "",
  role: "staff",
  password: "",
};

function fmtDate(iso: string | null) {
  return iso
    ? new Date(iso).toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Never";
}

export function StaffManager({ currentUid }: { currentUid: string }) {
  const toast = useToast();
  const online = useOnlineStatus();
  const list = useStaffList();
  const create = useCreateStaff();
  const update = useUpdateStaff();
  const reset = useResetPassword();
  const del = useDeleteStaff();

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"active" | "inactive" | "all">("active");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [confirm, setConfirm] = useState<StaffMember | null>(null);
  const [deleting, setDeleting] = useState<StaffMember | null>(null);
  const [resetFor, setResetFor] = useState<StaffMember | null>(null);
  const [revealed, setRevealed] = useState<{
    email: string;
    password: string;
  } | null>(null);

  const rows = useMemo(() => {
    const term = normalizeText(search);
    return (list.data ?? []).filter(
      (s) =>
        (status === "all" || (status === "active") === s.active) &&
        (!term ||
          normalizeText(`${s.fullName} ${s.login} ${s.phone}`).includes(
            term,
          )),
    );
  }, [list.data, search, status]);

  const form = useForm<StaffCreateInput>({
    resolver: zodResolver(
      staffCreateInput,
    ) as unknown as Resolver<StaffCreateInput>,
    defaultValues: EMPTY,
  });
  useEffect(() => {
    if (formOpen)
      form.reset(
        editing
          ? {
              fullName: editing.fullName,
              login: editing.login,
              phone: editing.phone,
              role: editing.role,
              password: "",
            }
          : EMPTY,
      );
  }, [formOpen, editing, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      if (editing) {
        const patch: Record<string, unknown> = {};
        if (values.fullName !== editing.fullName)
          patch.fullName = values.fullName;
        if (values.phone !== editing.phone) patch.phone = values.phone;
        if (values.role !== editing.role) patch.role = values.role;
        if (Object.keys(patch).length)
          await update.mutateAsync({ id: editing.id, patch });
        toast.success("Account updated.");
      } else {
        const res = await create.mutateAsync(values);
        toast.success("Account created.");
        if (res.generatedPassword)
          setRevealed({
            email: String(values.login),
            password: res.generatedPassword,
          });
      }
      setFormOpen(false);
    } catch (error) {
      if (error instanceof ApiClientError && error.code === "duplicate")
        form.setError("login", { message: error.message });
      else
        toast.error(
          error instanceof ApiClientError
            ? error.message
            : "Could not save the account.",
        );
    }
  });

  async function toggleActive(s: StaffMember) {
    try {
      await update.mutateAsync({ id: s.id, patch: { active: !s.active } });
      toast.success(
        s.active
          ? `${s.fullName} deactivated — signed out everywhere.`
          : `${s.fullName} reactivated.`,
      );
      setConfirm(null);
    } catch (error) {
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : "Could not change the account.",
      );
    }
  }

  async function doReset(s: StaffMember) {
    try {
      const res = await reset.mutateAsync({ id: s.id, password: "" });
      setResetFor(null);
      if (res.generatedPassword)
        setRevealed({ email: s.login, password: res.generatedPassword });
    } catch (error) {
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : "Could not reset the password.",
      );
    }
  }

  async function doDelete(s: StaffMember) {
    try {
      await del.mutateAsync(s.id);
      toast.success(`${s.fullName} permanently deleted from database.`);
      setDeleting(null);
    } catch (error) {
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : "Could not delete the account.",
      );
    }
  }

  const saving = create.isPending || update.isPending;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
            <Users className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Staff</h1>
            <p className="text-sm text-muted">
              Every person gets their own login. Deactivating signs them out
              immediately.
            </p>
          </div>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
          disabled={!online}
          className="w-full sm:w-auto"
        >
          <Plus className="size-4" aria-hidden /> Add account
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, username or phone"
            aria-label="Search staff"
            className="pl-9"
          />
        </div>
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
          className="sm:w-40"
        >
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="all">All</option>
        </Select>
      </div>

      {list.isPending ? (
        <Skeleton className="h-60" />
      ) : list.isError ? (
        <Card className="p-8 text-center text-sm text-danger">
          Could not load accounts.
        </Card>
      ) : rows.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted">
          No accounts match.
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-border">
            {rows.map((s) => (
              <li
                key={s.id}
                className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "font-medium",
                        !s.active && "text-muted line-through",
                      )}
                    >
                      {s.fullName}
                    </span>
                    <Badge tone={s.role === "admin" ? "info" : "neutral"}>
                      {ROLE_LABEL[s.role]}
                    </Badge>
                    {!s.active && <Badge tone="danger">Inactive</Badge>}
                    {s.id === currentUid && <Badge tone="success">You</Badge>}
                  </div>
                  <p className="truncate text-xs text-muted">
                    {s.login}
                    {s.phone ? ` · ${s.phone}` : ""} · Last sign-in:{" "}
                    {fmtDate(s.lastSignInAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!online}
                    onClick={() => {
                      setEditing(s);
                      setFormOpen(true);
                    }}
                  >
                    <Pencil className="size-3.5" aria-hidden /> Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!online || !s.active}
                    onClick={() => setResetFor(s)}
                  >
                    <KeyRound className="size-3.5" aria-hidden /> Reset password
                  </Button>
                  {s.id !== currentUid &&
                    (s.active ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!online}
                        onClick={() => setConfirm(s)}
                      >
                        <PowerOff className="size-3.5" aria-hidden /> Deactivate
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!online || update.isPending}
                        onClick={() => toggleActive(s)}
                      >
                        <Power className="size-3.5" aria-hidden /> Reactivate
                      </Button>
                    ))}
                  {s.id !== currentUid && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger"
                      disabled={!online}
                      onClick={() => setDeleting(s)}
                    >
                      <Trash2 className="size-3.5" aria-hidden /> Delete
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Dialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        dismissible={!saving}
        title={editing ? "Edit account" : "Add account"}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setFormOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="staff-form"
              loading={saving}
              disabled={!online}
            >
              {editing ? "Save" : "Create account"}
            </Button>
          </>
        }
      >
        <form
          id="staff-form"
          onSubmit={onSubmit}
          noValidate
          className="flex flex-col gap-4"
        >
          <Field
            id="staff-name"
            label="Full name"
            error={form.formState.errors.fullName?.message}
          >
            <Input
              id="staff-name"
              data-autofocus=""
              invalid={Boolean(form.formState.errors.fullName)}
              {...form.register("fullName")}
            />
          </Field>
          <Field
            id="staff-login"
            label="Username (used to sign in)"
            hint={editing ? "The username can't be changed." : "e.g. ramesh — or a full email address."}
            error={form.formState.errors.login?.message}
          >
            <Input
              id="staff-login"
              autoCapitalize="none"
              spellCheck={false}
              disabled={editing !== null}
              invalid={Boolean(form.formState.errors.login)}
              {...form.register("login")}
            />
          </Field>
          <Field
            id="staff-phone"
            label="Phone (optional)"
            error={form.formState.errors.phone?.message}
          >
            <Input
              id="staff-phone"
              type="tel"
              inputMode="tel"
              {...form.register("phone")}
            />
          </Field>
          <Field
            id="staff-role"
            label="Role"
            hint="Administrators can change stock and manage everything."
          >
            <Select
              id="staff-role"
              disabled={editing?.id === currentUid}
              {...form.register("role")}
            >
              <option value="staff">Staff</option>
              <option value="admin">Administrator</option>
            </Select>
          </Field>
          {!editing && (
            <Field
              id="staff-password"
              label="Password (optional)"
              hint="Leave empty to generate a strong password."
              error={form.formState.errors.password?.message}
            >
              <Input
                id="staff-password"
                type="password"
                autoComplete="new-password"
                {...form.register("password")}
              />
            </Field>
          )}
        </form>
      </Dialog>

      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        dismissible={!update.isPending}
        title="Deactivate account?"
        description={
          confirm
            ? `${confirm.fullName} will be signed out on all devices and can't sign in until reactivated. Their slips and history are kept.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setConfirm(null)}
              disabled={update.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={update.isPending}
              onClick={() => confirm && toggleActive(confirm)}
            >
              Deactivate
            </Button>
          </>
        }
      />

      <Dialog
        open={resetFor !== null}
        onClose={() => setResetFor(null)}
        dismissible={!reset.isPending}
        title="Reset password?"
        description={
          resetFor
            ? `A new password is generated for ${resetFor.fullName}. Their old password stops working.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setResetFor(null)}
              disabled={reset.isPending}
            >
              Cancel
            </Button>
            <Button
              loading={reset.isPending}
              onClick={() => resetFor && doReset(resetFor)}
            >
              Generate new password
            </Button>
          </>
        }
      />

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        dismissible={!del.isPending}
        title={deleting ? `Permanently delete ${deleting.fullName}?` : ""}
        description="This permanently removes their login and profile from the database. Past slips remain without a user link. This cannot be undone."
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setDeleting(null)}
              disabled={del.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              onClick={() => deleting && void doDelete(deleting)}
            >
              Delete from database
            </Button>
          </>
        }
      />

      <Dialog
        open={revealed !== null}
        onClose={() => setRevealed(null)}
        title="Password — shown once"
        description="Give this to the person securely. It won't be shown again."
        footer={<Button onClick={() => setRevealed(null)}>Done</Button>}
      >
        {revealed && (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-muted">{revealed.email}</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-control bg-surface-muted px-3 py-2 font-mono text-base select-all">
                {revealed.password}
              </code>
              <Button
                variant="outline"
                size="icon"
                aria-label="Copy password"
                onClick={() =>
                  navigator.clipboard
                    ?.writeText(revealed.password)
                    .then(() => toast.success("Copied."))
                }
              >
                <Copy className="size-4" />
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
