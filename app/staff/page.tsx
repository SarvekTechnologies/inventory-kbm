import { redirect } from "next/navigation";

/** Staff land on the inventory, their main screen. */
export default function StaffHomePage() {
  redirect("/staff/inventory");
}
