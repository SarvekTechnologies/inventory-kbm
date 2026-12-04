"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { UserRound } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { getSupabase } from "@/frontend/lib/supabase";
import { displayLogin, ROLE_LABEL, type SessionUser } from "@/shared/roles";

const changeSchema = z
  .object({
    current: z.string().min(1, "Enter your current password"),
    next: z.string().min(6, "At least 6 characters").max(72),
    confirm: z.string(),
  })
  .refine((v) => v.next === v.confirm, { path: ["confirm"], message: "Passwords don't match" })
  .refine((v) => v.next !== v.current, { path: ["next"], message: "Choose a different password" });

type ChangeValues = z.infer<typeof changeSchema>;

/** Your account: who you are, and changing your own password. */
export function ProfileView({ user }: { user: SessionUser }) {
  const toast = useToast();
  const online = useOnlineStatus();
  const form = useForm<ChangeValues>({ resolver: zodResolver(changeSchema), defaultValues: { current: "", next: "", confirm: "" } });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ current, next }) => {
    const supabase = getSupabase();
    if (!user.email) return toast.error("Please sign in again.");
    // Check the current password first, so a borrowed signed-in phone can't change it.
    const check = await supabase.auth.signInWithPassword({ email: user.email, password: current });
    if (check.error) {
      form.setError("current", { message: "Current password is not correct." });
      return;
    }
    const { error } = await supabase.auth.updateUser({ password: next });
    if (error) {
      toast.error(error.code === "same_password" ? "Choose a different password." : "Could not change the password. Try again.");
      return;
    }
    form.reset();
    toast.success("Password changed.");
  });

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <h1 className="flex items-center gap-2 text-2xl font-semibold">
        <UserRound className="size-6 text-primary" aria-hidden /> My account
      </h1>
      <Card>
        <CardContent className="pt-5">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-2">
            <dt className="text-muted">Name</dt>
            <dd>{user.displayName}</dd>
            <dt className="text-muted">Username</dt>
            <dd className="truncate">{displayLogin(user.email)}</dd>
            <dt className="text-muted">Role</dt>
            <dd>{ROLE_LABEL[user.role]}</dd>
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Change password</CardTitle>
          <CardDescription>At least 6 characters.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <Field id="pw-current" label="Current password" error={errors.current?.message}>
              <Input id="pw-current" type="password" className="h-12 text-base" autoComplete="current-password" invalid={Boolean(errors.current)} {...form.register("current")} />
            </Field>
            <Field id="pw-next" label="New password" error={errors.next?.message}>
              <Input id="pw-next" type="password" className="h-12 text-base" autoComplete="new-password" invalid={Boolean(errors.next)} {...form.register("next")} />
            </Field>
            <Field id="pw-confirm" label="New password again" error={errors.confirm?.message}>
              <Input id="pw-confirm" type="password" className="h-12 text-base" autoComplete="new-password" invalid={Boolean(errors.confirm)} {...form.register("confirm")} />
            </Field>
            <Button type="submit" size="lg" loading={isSubmitting} disabled={!online} className="self-start">
              Change password
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
