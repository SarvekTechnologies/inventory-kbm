import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { SlipView } from "@/frontend/components/slips/slip-view";

export const metadata: Metadata = { title: "Loading slip" };

export default function Page({ params }: PageProps<"/staff/slips/[id]">) {
  return (
    <RequirePermission permission="slips.readOwn">
      <View params={params} />
    </RequirePermission>
  );
}

async function View({ params }: { params: PageProps<"/staff/slips/[id]">["params"] }) {
  const { id } = await params;
  return <SlipView key={id} id={id} area="staff" />;
}
