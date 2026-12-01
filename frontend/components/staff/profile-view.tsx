"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { FirebaseError } from "firebase/app";
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from "firebase/auth";
import { UserRound } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/frontend/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { apiFetch } from "@/frontend/lib/api-client";
import { getClientFirebase } from "@/frontend/lib/firebase";
import { useMyProfile } from "@/frontend/queries/staff";
import { ROLE_LABEL, type SessionUser } from "@/shared/roles";

const changeSchema = z
  .object({
    current: z.string().min(1, "Enter your current password"),
    next: z.string().min(8, "At least 8 characters").max(128),
    confirm: z.string(),
  })
  .refine((v) => v.next === v.confirm, {
    path: ["confirm"],
    message: "Passwords don't match",
  })
  .refine((v) => v.next !== v.current, {
    path: ["next"],
    message: "Choose a different password",
  });

type ChangeValues = z.infer<typeof changeSchema>;

export function ProfileView({ user }: { user: SessionUser }) {
  const toast = useToast();
  const online = useOnlineStatus();
  const profile = useMyProfile(user.uid);
  const form = useForm<ChangeValues>({
    resolver: zodResolver(changeSchema),
    defaultValues: { current: "", next: "", confirm: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ current, next }) => {
    const { auth } = getClientFirebase();
    const fbUser = auth.currentUser;
    if (!fbUser?.email) {
      toast.error("Please sign in again.");
      return;
    }
    try {
      await reauthenticateWithCredential(
        fbUser,
        EmailAuthProvider.credential(fbUser.email, current),
      );
      await updatePassword(fbUser, next);
      // A password change revokes existing sessions: mint a fresh one.
      const idToken = await fbUser.getIdToken(true);
      await apiFetch("/api/auth/session", { body: { idToken } });
      form.reset();
      toast.success("Password changed.");
    } catch (error) {
      if (
        error instanceof FirebaseError &&
        (error.code === "auth/invalid-credential" ||
          error.code === "auth/wrong-password")
      ) {
        form.setError("current", { message: "Current password is incorrect" });
      } else if (
        error instanceof FirebaseError &&
        error.code === "auth/too-many-requests"
      ) {
        toast.error("Too many attempts. Try again later.");
      } else {
        toast.error("Could not change the password.");
      }
    }
  });

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <div className="flex items-center gap-3">
        <span className="flex size-12 items-center justify-center rounded-full bg-info-soft text-primary">
          <UserRound className="size-6" aria-hidden />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {user.displayName}
          </h1>
          <p className="text-sm text-muted">{ROLE_LABEL[user.role]}</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted">Email</dt>
            <dd className="truncate">{user.email ?? "—"}</dd>
            <dt className="text-muted">Phone</dt>
            <dd>{profile.data?.phone || "—"}</dd>
            <dt className="text-muted">Role</dt>
            <dd>{ROLE_LABEL[user.role]}</dd>
          </dl>
          <p className="mt-3 text-xs text-muted">
            To change your name or phone, ask an administrator.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Change password</CardTitle>
          <CardDescription>You stay signed in on this device.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <Field
              id="pw-current"
              label="Current password"
              error={errors.current?.message}
            >
              <Input
                id="pw-current"
                type="password"
                autoComplete="current-password"
                invalid={Boolean(errors.current)}
                {...form.register("current")}
              />
            </Field>
            <Field
              id="pw-next"
              label="New password"
              error={errors.next?.message}
            >
              <Input
                id="pw-next"
                type="password"
                autoComplete="new-password"
                invalid={Boolean(errors.next)}
                {...form.register("next")}
              />
            </Field>
            <Field
              id="pw-confirm"
              label="Confirm new password"
              error={errors.confirm?.message}
            >
              <Input
                id="pw-confirm"
                type="password"
                autoComplete="new-password"
                invalid={Boolean(errors.confirm)}
                {...form.register("confirm")}
              />
            </Field>
            <Button
              type="submit"
              loading={isSubmitting}
              disabled={!online}
              className="self-start"
            >
              Change password
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
