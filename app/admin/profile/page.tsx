import type { Metadata } from "next";
import { ProfilePage } from "@/frontend/components/staff/profile-page";

export const metadata: Metadata = { title: "Profile" };

export default function Page() {
  return <ProfilePage />;
}
