import { redirect } from "next/navigation";

/** New products are added (one or many) on "Add products & stock". */
export default function Page() {
  redirect("/admin/inventory/add");
}
