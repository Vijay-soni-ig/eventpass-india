import { WaitingLine, YourTurn } from "@/components/events/WaitingLine";
import type { StallLine } from "@/hooks/exhibitor/useStallLine";
import { mustWait } from "@/lib/saleLine";

/** Above the stalls: where the exhibitor is in the line, or how long they have to choose. */
export function StallLineNotice({ stallLine: { line, waited, timezone, joinAgain } }: { stallLine: StallLine }) {
  if (mustWait(line)) return <WaitingLine line={line} what="stall" timezone={timezone} onJoinAgain={joinAgain} look="strip" />;
  return <YourTurn line={line} waited={waited} what="stall" />;
}
