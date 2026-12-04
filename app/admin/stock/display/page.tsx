import { redirect } from "next/navigation";

// "Display pieces" moved to the Display Area section.
export default function Page() {
  redirect("/admin/display/transfer");
}
