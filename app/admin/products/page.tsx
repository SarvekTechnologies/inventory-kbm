import { redirect } from "next/navigation";

/** Products are browsed company-first on the inventory page. */
export default function Page() {
  redirect("/admin/inventory");
}
