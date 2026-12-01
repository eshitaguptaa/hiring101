import { RadarClient } from "@/components/RadarClient";
import { radarData } from "@/lib/radarData";

export const dynamic = "force-dynamic";

export default function RadarPage() {
  return <RadarClient initial={radarData({ view: "matches" })} />;
}
