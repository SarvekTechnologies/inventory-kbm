import { AppShell } from "@/frontend/components/layout/app-shell";

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <AppShell area="admin">{children}</AppShell>;
}
