import { ServerDetailPage } from "@/components/server/ServerPages";

export default function Page({ params }: { params: { id: string } }) {
  return <ServerDetailPage key={params.id} id={params.id} />;
}
