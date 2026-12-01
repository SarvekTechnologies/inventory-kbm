import { Building2, Layers, Ruler, Warehouse, type LucideIcon } from "lucide-react";
import type { MasterRecord, MasterType } from "@/shared/master-data";

/** UI description of each master-data screen. Client-safe. */

export interface FieldConfig {
  key: string;
  label: string;
  kind: "text" | "textarea" | "number";
  placeholder?: string;
  hint?: string;
  /** Show in the list table/cards. */
  listed?: boolean;
}

export interface MasterScreenConfig<T extends MasterType = MasterType> {
  type: T;
  singular: string;
  plural: string;
  description: string;
  icon: LucideIcon;
  /** Main display value of a row. */
  title: (row: MasterRecord<T>) => string;
  fields: FieldConfig[];
  defaults: Record<string, string | number>;
  searchText: (row: MasterRecord<T>) => string;
}

export const MASTER_SCREENS: { [T in MasterType]: MasterScreenConfig<T> } = {
  companies: {
    type: "companies",
    singular: "Company",
    plural: "Companies",
    description: "Manufacturers and brands, e.g. Atom, Florex.",
    icon: Building2,
    title: (r) => r.name,
    fields: [{ key: "name", label: "Company name", kind: "text", placeholder: "e.g. Atom" }],
    defaults: { name: "" },
    searchText: (r) => r.name,
  },
  categories: {
    type: "categories",
    singular: "Category",
    plural: "Categories",
    description: "Product groups, e.g. Floor Tiles, Wall Tiles.",
    icon: Layers,
    title: (r) => r.name,
    fields: [{ key: "name", label: "Category name", kind: "text", placeholder: "e.g. Floor Tiles" }],
    defaults: { name: "" },
    searchText: (r) => r.name,
  },
  sizes: {
    type: "sizes",
    singular: "Size",
    plural: "Sizes",
    description: "Tile sizes, e.g. 2×2, 2×4, 12×18. Spacing and x/× are normalised.",
    icon: Ruler,
    title: (r) => r.label,
    fields: [
      { key: "label", label: "Size", kind: "text", placeholder: "e.g. 12x18", hint: "Saved as 12×18" },
      {
        key: "sortOrder",
        label: "Sort order",
        kind: "number",
        hint: "Lower numbers appear first in lists",
        listed: true,
      },
    ],
    defaults: { label: "", sortOrder: 0 },
    searchText: (r) => r.label,
  },
  godowns: {
    type: "godowns",
    singular: "Godown",
    plural: "Godowns",
    description: "Warehouses where stock is kept.",
    icon: Warehouse,
    title: (r) => r.name,
    fields: [
      { key: "name", label: "Godown name", kind: "text", placeholder: "e.g. Main Godown" },
      { key: "code", label: "Short code", kind: "text", placeholder: "e.g. MAIN", hint: "Unique, up to 12 letters/numbers", listed: true },
      { key: "address", label: "Location / address", kind: "textarea", listed: true },
      { key: "description", label: "Description", kind: "textarea" },
    ],
    defaults: { name: "", code: "", address: "", description: "" },
    searchText: (r) => `${r.name} ${r.code} ${r.address}`,
  },
};
