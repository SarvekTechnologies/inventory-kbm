import { AppShell } from "@/frontend/components/layout/app-shell";

export default function StaffLayout({ children }: LayoutProps<"/staff">) {
  return <AppShell area="staff">{children}</AppShell>;
}
