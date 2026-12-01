import type { Metadata } from "next";
import { MasterDataPage } from "@/frontend/components/master-data/master-data-page";

export const metadata: Metadata = { title: "Categories" };

export default function Page() {
  return <MasterDataPage type="categories" />;
}