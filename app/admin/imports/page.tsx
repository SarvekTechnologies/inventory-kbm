import { redirect } from "next/navigation";

/** The Excel import now lives on "Add products & stock". */
export default function Page() {
  redirect("/admin/inventory/add");
}
