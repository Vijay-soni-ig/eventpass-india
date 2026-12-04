import { useState } from "react";
import { Eye, EyeOff, ImagePlus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DEFAULT_BACKGROUND_BRIGHTNESS,
  DEFAULT_BACKGROUND_FIT,
  DEFAULT_BACKGROUND_OPACITY,
  type BackgroundFit,
} from "@/components/floorplan/FloorPlanBackground";
import type { FloorPlan } from "@/hooks/organizer/useFloorPlanLayout";
import { FIT_OPTIONS, type useBackgroundSettings } from "./useBackgroundSettings";
import { resolveAssetUrl } from "@/lib/utils";

type BackgroundSettings = ReturnType<typeof useBackgroundSettings>;

export function BackgroundPanel({
  plan,
  editable,
  settings,
  onUpload,
  uploading,
}: {
  plan: FloorPlan;
  editable: boolean;
  settings: BackgroundSettings;
  /** Uploads and attaches a new image (PNG, JPG, WebP or PDF). Omitted when the user cannot upload. */
  onUpload?: (file: File) => void;
  uploading?: boolean;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const url = plan.backgroundUrl ? resolveAssetUrl(plan.backgroundUrl) : null;
  const { values, visible } = settings;
  const adjustable = editable && !!url;
  const isDefault =
    values.opacity === DEFAULT_BACKGROUND_OPACITY &&
    values.brightness === DEFAULT_BACKGROUND_BRIGHTNESS &&
    values.fit === DEFAULT_BACKGROUND_FIT;

  // Nothing to manage for a plan nobody can add an image to.
  if (!url && !(editable && onUpload)) return null;

  const upload = onUpload && editable && (
    <Button type="button" size="sm" variant={url ? "outline" : "default"} asChild disabled={uploading}>
      <label className="cursor-pointer">
        <ImagePlus className="w-4 h-4 mr-1" />
        {uploading ? "Uploading..." : url ? "Replace image" : "Add background"}
        <input
          type="file"
          aria-label={url ? "Replace background image" : "Add background image"}
          accept="image/png,image/jpeg,image/webp,application/pdf"
          className="hidden"
          disabled={uploading}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUpload(file);
            e.target.value = "";
          }}
        />
      </label>
    </Button>
  );

  return (
    <>
      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the background image?</AlertDialogTitle>
            <AlertDialogDescription>
              The venue image is taken off this draft. Your stalls and elements stay exactly where they are. You can add an image again at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep image</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmRemove(false);
                void settings.remove();
              }}
            >
              Remove background
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Popover onOpenChange={(open) => !open && settings.flush()}>
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="outline">
            <ImagePlus className="w-4 h-4 mr-1" />
            Background
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 space-y-4">
          {url ? (
            <div className="flex items-center gap-3">
              <div
                aria-hidden
                className="h-14 w-20 shrink-0 rounded-md border border-border bg-muted bg-contain bg-center bg-no-repeat"
                style={{ backgroundImage: `url(${url})` }}
              />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">Venue image</p>
                <p className="text-xs text-muted-foreground">Shown behind the stalls on the map.</p>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-9 w-9 shrink-0"
                aria-label={visible ? "Hide background while editing" : "Show background"}
                aria-pressed={!visible}
                title={visible ? "Hide while editing (not saved)" : "Show background"}
                onClick={() => settings.setVisible(!visible)}
              >
                {visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No background image. Add the venue drawing (PNG, JPG, WebP or PDF) so stalls line up with the real layout.
            </p>
          )}

          {adjustable && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="bg-opacity" className="text-sm">Opacity</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">{values.opacity}%</span>
                </div>
                <Slider
                  id="bg-opacity"
                  aria-label="Background opacity"
                  min={5}
                  max={100}
                  step={5}
                  value={[values.opacity]}
                  onValueChange={([v]) => settings.change({ opacity: v })}
                />
                <p className="text-xs text-muted-foreground">Lower it so the stalls stand out from a busy drawing.</p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="bg-brightness" className="text-sm">Dark / Light</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {values.brightness === 100 ? "Original" : values.brightness < 100 ? `Darker ${100 - values.brightness}%` : `Lighter ${values.brightness - 100}%`}
                  </span>
                </div>
                <Slider
                  id="bg-brightness"
                  aria-label="Background brightness, darker to lighter"
                  min={40}
                  max={160}
                  step={5}
                  value={[values.brightness]}
                  onValueChange={([v]) => settings.change({ brightness: v })}
                />
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Darker</span>
                  <span>Lighter</span>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-sm">Image size</Label>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  className="justify-start"
                  value={values.fit}
                  onValueChange={(v) => v && settings.change({ fit: v as BackgroundFit })}
                  aria-label="Background size"
                >
                  {FIT_OPTIONS.map((option) => (
                    <ToggleGroupItem key={option.value} value={option.value} aria-label={`${option.label}: ${option.hint}`} title={option.hint} className="flex-1">
                      {option.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            </div>
          )}

          {(upload || adjustable) && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              {upload}
              {adjustable && (
                <>
                  <Button type="button" size="sm" variant="ghost" onClick={settings.reset} disabled={isDefault}>
                    <RotateCcw className="w-4 h-4 mr-1" />
                    Reset
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="ml-auto text-destructive hover:text-destructive"
                    onClick={() => setConfirmRemove(true)}
                    disabled={settings.removing}
                  >
                    <Trash2 className="w-4 h-4 mr-1" />
                    Remove
                  </Button>
                </>
              )}
            </div>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}
