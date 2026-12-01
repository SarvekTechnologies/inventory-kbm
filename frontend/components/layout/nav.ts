import {
  ArrowLeftRight,
  BarChart3,
  FileSpreadsheet,
  BookOpenText,
  Boxes,
  Building2,
  ClipboardList,
  FilePlus2,
  House,
  Layers,
  Package,
  Ruler,
  ScrollText,
  SlidersHorizontal,
  UserRound,
  Users,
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

/** Only pages that exist are listed; later phases add their own entries. */
export const NAV: Record<Role, NavSection[]> = {
  admin: [
    {
      items: [
        { href: "/admin", label: "Dashboard", icon: House },
        {
          href: "/admin/slips",
          label: "Loading slips",
          icon: ClipboardList,
          badge: "pendingSlips",
        },
        {
          href: "/admin/slips/new",
          label: "New loading slip",
          icon: FilePlus2,
        },

        { href: "/admin/inventory", label: "Inventory", icon: Boxes },
        { href: "/admin/reports", label: "Reports", icon: BarChart3 },
      ],
    },
    {
      title: "Catalogue",
      items: [
        { href: "/admin/inventory", label: "Inventory", icon: Boxes },
        { href: "/admin/products", label: "Products", icon: Package },
        {
          href: "/admin/imports",
          label: "Import from Excel",
          icon: FileSpreadsheet,
        },
      ],
    },
    {
      title: "Stock",
      items: [
        { href: "/admin/ledger", label: "Ledger", icon: BookOpenText },
        {
          href: "/admin/stock/transfers",
          label: "Transfers",
          icon: ArrowLeftRight,
        },
        {
          href: "/admin/stock/adjustments",
          label: "Adjustments",
          icon: SlidersHorizontal,
        },
      ],
    },
    {
      title: "Master data",
      items: [
        { href: "/admin/companies", label: "Companies", icon: Building2 },
        { href: "/admin/categories", label: "Categories", icon: Layers },
        { href: "/admin/sizes", label: "Sizes", icon: Ruler },
        { href: "/admin/godowns", label: "Godowns", icon: Warehouse },
      ],
    },
    {
      title: "People",
      items: [
        { href: "/admin/staff", label: "Staff", icon: Users },
        { href: "/admin/audit", label: "Audit log", icon: ScrollText },
        { href: "/admin/profile", label: "My profile", icon: UserRound },
      ],
    },
  ],
  staff: [
    {
      items: [
        { href: "/staff/inventory", label: "Inventory", icon: Boxes },
        {
          href: "/staff/slips/new",
          label: "New loading slip",
          icon: FilePlus2,
        },
        {
          href: "/staff/slips",
          label: "My loading slips",
          icon: ClipboardList,
        },
        { href: "/staff/profile", label: "Profile", icon: UserRound },
      ],
    },
  ],
};
