import { useEffect, useState } from "react";
import { ChevronsDown, ChevronsUp, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sameRoom } from "@/lib/stageSchedule";
import { elementMeta, type ElementGeometry } from "@/components/floorplan/floorPlanElements";

export type ElementPatch = Partial<Pick<ElementGeometry, "label" | "x" | "y" | "width" | "height" | "rotation" | "zIndex">>;

interface ElementPanelProps {
  element: ElementGeometry;
  canEdit: boolean;
  canvasWidth: number;
  canvasHeight: number;
  siblingZIndexes: number[];
  onCommit: (patch: ElementPatch) => void;
  onRemove: () => void;
  /** Rooms of the event's sessions, for a stage; undefined while unknown. */
  sessionRooms?: SessionRooms;
}

export interface SessionRooms {
  names: string[];
  /** False when the event has more sessions than were read, so a room may be missing. */
  complete: boolean;
}

/** The longest label the server takes. */
const MAX_LABEL = 80;

/** Properties of the selected aisle / entrance / stage / label. */
export function ElementPanel({ element, canEdit, canvasWidth, canvasHeight, siblingZIndexes, onCommit, onRemove, sessionRooms }: ElementPanelProps) {
  const meta = elementMeta(element.type);
  const Icon = meta.icon;
  const isText = element.type === "label";
  const linkedRoom = sessionRooms?.names.find((room) => sameRoom(room, element.label));
  const [text, setText] = useState(element.label ?? "");
  const [form, setForm] = useState({ x: element.x, y: element.y, width: element.width, height: element.height, rotation: element.rotation });

  // Follow the element when it is dragged, nudged or restored by undo.
  useEffect(() => {
    setForm({ x: element.x, y: element.y, width: element.width, height: element.height, rotation: element.rotation });
  }, [element.id, element.x, element.y, element.width, element.height, element.rotation]);
  useEffect(() => {
    setText(element.label ?? "");
  }, [element.id, element.label]);

  function commitText() {
    const next = text.trim();
    if (next === (element.label ?? "")) return;
    if (isText && !next) {
      toast.error("A text label needs some text");
      setText(element.label ?? "");
      return;
    }
    onCommit({ label: next || null });
  }

  function commitGeometry() {
    const width = Math.min(Math.max(1, form.width), canvasWidth);
    const height = Math.min(Math.max(1, form.height), canvasHeight);
    const x = Math.min(Math.max(0, form.x), Math.max(0, canvasWidth - width));
    const y = Math.min(Math.max(0, form.y), Math.max(0, canvasHeight - height));
    const rotation = Math.min(360, Math.max(-360, form.rotation));
    onCommit({ x, y, width, height, rotation });
  }

  const numberField = (key: keyof typeof form, label: string, className?: string) => (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label htmlFor={`element-${key}`} className="text-xs">
        {label}
      </Label>
      <Input
        id={`element-${key}`}
        type="number"
        disabled={!canEdit}
        value={Number.isFinite(form[key]) ? form[key] : ""}
        onChange={(e) => setForm((f) => ({ ...f, [key]: Number(e.target.value) }))}
        onBlur={commitGeometry}
        onKeyDown={(e) => e.key === "Enter" && commitGeometry()}
      />
    </div>
  );

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <h4 className="font-semibold text-sm flex items-center gap-2">
        <Icon className="w-4 h-4 text-muted-foreground" />
        {meta.name}
      </h4>

      <div className="space-y-1">
        <Label htmlFor="element-text" className="text-xs">
          {isText ? "Text" : "Label (optional)"}
        </Label>
        <Input
          id="element-text"
          disabled={!canEdit}
          value={text}
          maxLength={MAX_LABEL}
          placeholder={isText ? "e.g. Hall A" : meta.showNameByDefault ? meta.name : "Shown on the plan"}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => e.key === "Enter" && commitText()}
        />
      </div>

      {element.type === "stage" && sessionRooms && (
        <div className="space-y-1">
          {sessionRooms.names.length > 0 ? (
            <>
              <Label htmlFor="element-room" className="text-xs">
                Sessions on this stage
              </Label>
              <Select value={linkedRoom ?? ""} disabled={!canEdit} onValueChange={(room) => onCommit({ label: room })}>
                <SelectTrigger id="element-room">
                  <SelectValue placeholder="Choose a session room" />
                </SelectTrigger>
                <SelectContent className="max-w-[calc(100vw-2rem)]">
                  {sessionRooms.names.map((room) => (
                    <SelectItem key={room} value={room} disabled={room.length > MAX_LABEL}>
                      {room}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {linkedRoom ? "Once this plan and its sessions are published, visitors can tap this stage to see what is on." : "Names the stage after the room, so visitors can tap it to see what is on."}
                {sessionRooms.names.some((room) => room.length > MAX_LABEL) && ` Room names over ${MAX_LABEL} characters are too long for the plan; shorten them in Schedule.`}
                {!sessionRooms.complete && " Room not listed? Type its name as the label."}
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">To show what is on here, give your sessions a room in Schedule.</p>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {numberField("x", "X")}
        {numberField("y", "Y")}
        {numberField("width", "Width")}
        {numberField("height", "Height")}
        {numberField("rotation", "Rotation", "col-span-2")}
      </div>

      <div className="space-y-1">
        <Label className="text-xs">Stacking order</Label>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="flex-1"
            disabled={!canEdit}
            onClick={() => onCommit({ zIndex: Math.max(0, ...siblingZIndexes, element.zIndex) + 1 })}
          >
            <ChevronsUp className="w-3.5 h-3.5 mr-1" />
            Front
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="flex-1"
            disabled={!canEdit}
            onClick={() => onCommit({ zIndex: Math.min(0, ...siblingZIndexes, element.zIndex) - 1 })}
          >
            <ChevronsDown className="w-3.5 h-3.5 mr-1" />
            Back
          </Button>
        </div>
      </div>

      {canEdit && (
        <Button variant="destructive" size="sm" className="w-full" onClick={onRemove}>
          <Trash2 className="w-3.5 h-3.5 mr-2" />
          Remove from plan
        </Button>
      )}
    </div>
  );
}
