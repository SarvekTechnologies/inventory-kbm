import {
  ArrowLeftRight,
  BarChart3,
  FileSpreadsheet,
  BookOpenText,
  Boxes,
  Building2,
  History,
  MapPin,
  MonitorUp,
  Presentation,
  Undo2,
  ClipboardList,
  FilePlus2,
  House,
  Layers,
  PackagePlus,
  Ruler,
  ScrollText,
  SlidersHorizontal,
  UserRound,
  Users,
  Upload,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import type { Role } from "@/shared/roles";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Live counter shown next to the label. */
  badge?: "pendingSlips";
}

export interface NavSection {
  title?: string;
  items: NavItem[];
}

/** Plain words, few entries. Staff see exactly four sections. */
export const NAV: Record<Role, NavSection[]> = {
  admin: [
    {
      items: [
        { href: "/admin", label: "Dashboard", icon: House },
        { href: "/admin/inventory", label: "Inventory", icon: Boxes },
        { href: "/admin/slips", label: "Loading slips", icon: ClipboardList, badge: "pendingSlips" },
        { href: "/admin/slips/new", label: "Create slip", icon: FilePlus2 },
        { href: "/admin/slips/upload", label: "Upload slip", icon: Upload },
      ],
    },
    {
      title: "Stock",
      items: [
        { href: "/admin/inventory/add", label: "Add products & stock", icon: FileSpreadsheet },
        { href: "/admin/stock/receive", label: "Receive stock", icon: PackagePlus },
        { href: "/admin/stock/transfers", label: "Move stock", icon: ArrowLeftRight },
        { href: "/admin/stock/adjustments", label: "Correct a count", icon: SlidersHorizontal },
        { href: "/admin/ledger", label: "Stock history", icon: BookOpenText },
        { href: "/admin/reports", label: "Reports & Excel", icon: BarChart3 },
      ],
    },
    {
      title: "Display Area",
      items: [
        { href: "/admin/display/locations", label: "Display locations", icon: MapPin },
        { href: "/admin/display/transfer", label: "Transfer to display", icon: MonitorUp },
        { href: "/admin/display/stock", label: "Display stock", icon: Presentation },
        { href: "/admin/display/return", label: "Return stock", icon: Undo2 },
        { href: "/admin/display/history", label: "Display history", icon: History },
      ],
    },
    {
      title: "Lists",
      items: [
        { href: "/admin/companies", label: "Companies", icon: Building2 },
        { href: "/admin/sizes", label: "Sizes", icon: Ruler },
        { href: "/admin/godowns", label: "Godowns", icon: Warehouse },
        { href: "/admin/categories", label: "Categories", icon: Layers },
      ],
    },
    {
      title: "People",
      items: [
        { href: "/admin/staff", label: "Staff logins", icon: Users },
        { href: "/admin/audit", label: "Activity log", icon: ScrollText },
        { href: "/admin/profile", label: "My account", icon: UserRound },
      ],
    },
  ],
  staff: [
    {
      items: [
        { href: "/staff/inventory", label: "Inventory", icon: Boxes },
        { href: "/staff/slips/new", label: "Create slip", icon: FilePlus2 },
        { href: "/staff/slips/upload", label: "Upload slip", icon: Upload },
        { href: "/staff/slips", label: "My slips", icon: ClipboardList },
      ],
    },
    {
      items: [{ href: "/staff/profile", label: "My account", icon: UserRound }],
    },
  ],
};
