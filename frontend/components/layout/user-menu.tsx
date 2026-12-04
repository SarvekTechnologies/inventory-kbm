"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { logout } from "@/frontend/lib/auth-client";
import { hardNavigate } from "@/frontend/lib/hard-navigate";
import { ROLE_LABEL, type Role } from "@/shared/roles";

export function UserMenu({ displayName, role }: { displayName: string; role: Role }) {
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    await logout();
    // Full load: start clean after sign-out (no cached data from the previous user).
    hardNavigate("/login");
  }

  return (
    <div className="flex items-center gap-3">
      <div className="hidden min-w-0 flex-col items-end sm:flex">
        <span className="max-w-48 truncate text-sm font-medium">{displayName}</span>
        <Badge tone={role === "admin" ? "info" : "neutral"} className="mt-0.5">
          {ROLE_LABEL[role]}
        </Badge>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={handleSignOut}
        loading={signingOut}
        aria-label="Sign out"
      >
        {!signingOut && <LogOut className="size-4" aria-hidden />}
        <span className="hidden sm:inline">Sign out</span>
      </Button>
    </div>
  );
}
