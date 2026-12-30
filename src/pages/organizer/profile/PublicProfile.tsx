import { useEffect, useRef, useState } from "react";
import { siteOrigin } from "@/lib/nativeApp";
import { PageHeader } from "@/components/ui/page-header";
import { toast } from "sonner";
import { Globe2, Image as ImageIcon, Link2, Plus, Trash2, Copy, ExternalLink, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LocationPicker } from "@/components/ui/location-picker";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";

const BUSINESS_TYPES = ["Private Limited", "LLP", "Proprietorship", "Partnership", "Trust / Society / Association", "Other"];
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import {
  useOrganizerProfile,
  useUpdateOrganizerProfile,
  useUploadOrganizerLogo,
  useUploadOrganizerCover,
  useAddSocialLink,
  useDeleteSocialLink,
} from "@/hooks/organizer/useOrganizerProfile";
import type { Organizer } from "@/types/exhibitor";

const SOCIAL_PLATFORMS = ["instagram", "facebook", "linkedin", "twitter", "youtube", "other"] as const;

export default function PublicProfile() {
  const { user } = useAuth();
  const canManage = hasOrganizerPermission(user?.roles, "organizerProfile:manage");

  const { data: organizer, isLoading, isError, refetch } = useOrganizerProfile();
  const updateProfile = useUpdateOrganizerProfile();
  const uploadLogo = useUploadOrganizerLogo();
  const uploadCover = useUploadOrganizerCover();
  const addSocialLink = useAddSocialLink();
  const deleteSocialLink = useDeleteSocialLink();

  const logoInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const fromOrganizer = (source: Organizer | null | undefined = organizer) => ({
    name: source?.name ?? "",
    slug: source?.slug ?? "",
    description: source?.description ?? "",
    website: source?.website ?? "",
    city: source?.city ?? "",
    state: source?.state ?? "",
    country: source?.country ?? "",
    businessType: source?.businessType ?? "",
    address: source?.address ?? "",
    publicEmail: source?.publicEmail ?? "",
    publicPhone: source?.publicPhone ?? "",
    publicProfileEnabled: source?.publicProfileEnabled ?? false,
  });
  const [form, setForm] = useState(() => fromOrganizer());
  // What the form was last filled from. A reload of the profile (uploading the logo or cover, refocusing the
  // window) refills the form only when nothing has been typed since, so unsaved edits are never lost.
  const savedRef = useRef(form);
  const isDirty = JSON.stringify(form) !== JSON.stringify(savedRef.current);
  const [locationErrors, setLocationErrors] = useState<Record<string, string>>({});
  const [newSocialPlatform, setNewSocialPlatform] = useState<string>("");
  const [newSocialUrl, setNewSocialUrl] = useState("");

  useEffect(() => {
    if (!organizer) return;
    const next = fromOrganizer();
    // Compare with the values the form was filled from before this reload. The updater runs later, so read them now.
    const previous = JSON.stringify(savedRef.current);
    savedRef.current = next;
    setForm((current) => (JSON.stringify(current) === previous ? next : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fromOrganizer only reads `organizer`
  }, [organizer]);

  if (isLoading) return <LoadingState label="Loading profile..." />;
  if (isError) return <ErrorState description="Could not load your organizer profile." onRetry={() => refetch()} />;

  if (!organizer) {
    return <p className="text-muted-foreground">No organizer profile found for this account.</p>;
  }

  const handleSave = () => {
    const errors: Record<string, string> = {};
    const city = form.city.trim();
    const state = form.state.trim();
    const country = form.country.trim();
    const locationText = /^[\p{L}\p{M}0-9][\p{L}\p{M}0-9 .,'’()&/-]*$/u;
    if (city && (city.length < 2 || !locationText.test(city))) errors.city = "Enter a valid city";
    if (state && (state.length < 2 || !locationText.test(state))) errors.state = "Enter a valid state / province";
    if (country && (country.length < 2 || !locationText.test(country))) errors.country = "Select a valid country";
    const address = form.address.trim();
    if (address && address.length < 5) errors.address = "Enter the full business address";
    const name = form.name.trim();
    if (name.length < 2) errors.name = "Enter your organization's name";
    if (form.publicProfileEnabled && !form.slug.trim()) errors.slug = "Choose a public URL before making the profile public";
    setLocationErrors(errors);
    if (Object.keys(errors).length > 0) return;
    updateProfile.mutate({
      ...form,
      name,
      address,
      city: city || "",
      state: state || "",
      country: country || "",
    }, {
      onSuccess: (data) => {
        // Show exactly what was saved (trimmed values, the slug the server kept), with nothing left unsaved.
        const saved = fromOrganizer(data.organizer);
        savedRef.current = saved;
        setForm(saved);
        toast.success("Profile updated");
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update profile"),
    });
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    uploadLogo.mutate(file, {
      onSuccess: () => toast.success("Logo updated"),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to upload logo"),
    });
  };

  const handleCoverChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    uploadCover.mutate(file, {
      onSuccess: () => toast.success("Cover image updated"),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to upload cover image"),
    });
  };

  const handleAddSocialLink = () => {
    if (!newSocialPlatform || !newSocialUrl) {
      toast.error("Select a platform and enter a URL");
      return;
    }
    addSocialLink.mutate(
      { platform: newSocialPlatform, url: newSocialUrl },
      {
        onSuccess: () => {
          setNewSocialPlatform("");
          setNewSocialUrl("");
          toast.success("Social link added");
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to add social link"),
      }
    );
  };

  const publicUrl = organizer.slug ? `${siteOrigin()}/organizers/${organizer.slug}` : null;

  const copyUrl = async () => {
    if (!publicUrl) return;

    try {
      await navigator.clipboard.writeText(publicUrl);
      toast.success("Public profile URL copied");
    } catch {
      toast.error("Could not copy public profile URL");
    }
  };

  if (!canManage) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/50 p-4 text-sm text-muted-foreground">
        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
        <p>You don't have permission to manage this organizer's public profile. Contact an owner or admin.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Public profile" description="Manage how your organization appears to visitors"
        actions={
          <>
            <div className="flex flex-wrap gap-2">
          {publicUrl && (
            <>
              <Button variant="outline" size="sm" onClick={copyUrl} className="gap-2">
                <Copy className="w-4 h-4" /> Copy URL
              </Button>
              <Button asChild variant="outline" size="sm" className="gap-2">
                <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="w-4 h-4" /> Preview
                </a>
              </Button>
            </>
          )}
        </div>
          </>
        }
      />

      {/* Visibility */}
      <div className="bg-card border border-border rounded-xl p-6 flex items-center justify-between">
        <div>
          <Label htmlFor="public-profile-toggle">Public profile</Label>
          <p className="text-sm text-muted-foreground">
            {form.publicProfileEnabled === organizer.publicProfileEnabled
              ? form.publicProfileEnabled ? "Your profile is visible to visitors." : "Your profile is hidden from visitors."
              : form.publicProfileEnabled ? "Visitors will see your profile once you save." : "Your profile will be hidden once you save."}
          </p>
        </div>
        <Switch
          id="public-profile-toggle"
          checked={form.publicProfileEnabled}
          onCheckedChange={(checked) => setForm((f) => ({ ...f, publicProfileEnabled: checked }))}
        />
      </div>

      {/* Branding */}
      <div className="bg-card border border-border rounded-xl p-6 space-y-4">
        <h3 className="font-semibold flex items-center gap-2">
          <ImageIcon className="w-5 h-5 text-primary" />
          Branding
        </h3>
        <div className="grid sm:grid-cols-2 gap-6">
          <div className="space-y-2">
            <Label htmlFor="logo-upload">Logo</Label>
            <div className="flex items-center gap-3">
              {organizer.logoUrl && <img src={organizer.logoUrl} alt={`${organizer.name} logo`} className="w-16 h-16 rounded-lg object-cover border border-border" />}
              <Button variant="outline" size="sm" onClick={() => logoInputRef.current?.click()} disabled={uploadLogo.isPending}>
                {uploadLogo.isPending ? "Uploading..." : "Upload logo"}
              </Button>
              <input
                id="logo-upload"
                ref={logoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={handleLogoChange}
                aria-label="Upload logo image"
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="cover-upload">Cover image</Label>
            <div className="flex items-center gap-3">
              {organizer.coverImageUrl && <img src={organizer.coverImageUrl} alt={`${organizer.name} cover`} className="w-24 h-16 rounded-lg object-cover border border-border" />}
              <Button variant="outline" size="sm" onClick={() => coverInputRef.current?.click()} disabled={uploadCover.isPending}>
                {uploadCover.isPending ? "Uploading..." : "Upload Cover"}
              </Button>
              <input
                id="cover-upload"
                ref={coverInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={handleCoverChange}
                aria-label="Upload cover image"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Identity */}
      <div className="bg-card border border-border rounded-xl p-6 space-y-4">
        <h3 className="font-semibold flex items-center gap-2">
          <Globe2 className="w-5 h-5 text-primary" />
          Identity &amp; Description
        </h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="profile-name">Organization name</Label>
            <Input
              id="profile-name"
              value={form.name}
              maxLength={200}
              autoComplete="organization"
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              aria-invalid={!!locationErrors.name}
              aria-describedby={locationErrors.name ? "profile-name-error" : undefined}
            />
            {locationErrors.name && <p id="profile-name-error" role="alert" className="text-xs text-destructive">{locationErrors.name}</p>}
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="profile-slug">Public URL slug</Label>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground shrink-0">/organizers/</span>
              <Input
                id="profile-slug"
                value={form.slug}
                onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value.toLowerCase() }))}
                placeholder="your-organization"
                aria-invalid={!!locationErrors.slug}
                aria-describedby={locationErrors.slug ? "profile-slug-error" : undefined}
              />
            </div>
            {locationErrors.slug && <p id="profile-slug-error" role="alert" className="text-xs text-destructive">{locationErrors.slug}</p>}
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="profile-description">Description</Label>
            <Textarea
              id="profile-description"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Tell visitors about your organization"
              rows={4}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-website">Website</Label>
            <Input id="profile-website" value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} placeholder="https://example.com" />
          </div>
          <LocationPicker
            className="sm:col-span-2"
            idPrefix="profile"
            errors={{ country: locationErrors.country, state: locationErrors.state, city: locationErrors.city }}
            value={{ country: form.country, state: form.state, city: form.city }}
            onChange={(next) => setForm((f) => ({ ...f, ...next }))}
          />
        </div>
      </div>

      {/* Private business details: needed to finish onboarding, never shown to visitors. */}
      <div className="bg-card border border-border rounded-xl p-6 space-y-4">
        <h3 className="font-semibold flex items-center gap-2">
          <Lock className="w-5 h-5 text-primary" />
          Business details
        </h3>
        <p className="text-sm text-muted-foreground">
          Private. Used for your organizer account and invoices, and never shown on your public profile. Required to finish setting up your account.
        </p>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="profile-business-type">Business type</Label>
            <Select value={form.businessType || ""} onValueChange={(value) => setForm((f) => ({ ...f, businessType: value }))}>
              <SelectTrigger id="profile-business-type"><SelectValue placeholder="Select business type" /></SelectTrigger>
              <SelectContent>
                {[...BUSINESS_TYPES, ...(form.businessType && !BUSINESS_TYPES.includes(form.businessType) ? [form.businessType] : [])].map((type) => (
                  <SelectItem key={type} value={type}>{type}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="profile-business-address">Business address</Label>
            <Input
              id="profile-business-address"
              value={form.address}
              maxLength={300}
              autoComplete="street-address"
              onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              aria-invalid={!!locationErrors.address}
              aria-describedby={locationErrors.address ? "profile-business-address-error" : undefined}
              placeholder="Street, area, city and PIN code"
            />
            {locationErrors.address && <p id="profile-business-address-error" role="alert" className="text-xs text-destructive">{locationErrors.address}</p>}
          </div>
        </div>
      </div>

      {/* Public contact */}
      <div className="bg-card border border-border rounded-xl p-6 space-y-4">
        <h3 className="font-semibold">Public contact</h3>
        <p className="text-sm text-muted-foreground">
          Separate from your private account contact details — only what you enter here is ever shown to visitors.
        </p>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="profile-public-email">Public email</Label>
            <Input id="profile-public-email" type="email" value={form.publicEmail} onChange={(e) => setForm((f) => ({ ...f, publicEmail: e.target.value }))} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-public-phone">Public phone</Label>
            <Input id="profile-public-phone" value={form.publicPhone} onChange={(e) => setForm((f) => ({ ...f, publicPhone: e.target.value }))} />
          </div>
        </div>
      </div>

      {/* Social links */}
      <div className="bg-card border border-border rounded-xl p-6 space-y-4">
        <h3 className="font-semibold flex items-center gap-2">
          <Link2 className="w-5 h-5 text-primary" />
          Social Links
        </h3>
        <div className="space-y-2">
          {(organizer.socialLinks ?? []).map((link) => (
            <div key={link.id} className="flex items-center justify-between rounded-lg border border-border p-3">
              <div>
                <p className="font-medium text-sm capitalize">{link.platform}</p>
                <p className="text-xs text-muted-foreground truncate max-w-md">{link.url}</p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${link.platform} link`}
                onClick={() =>
                  deleteSocialLink.mutate(link.id, {
                    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to remove link"),
                  })
                }
              >
                <Trash2 className="w-4 h-4 text-destructive" />
              </Button>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-2">
            <Label htmlFor="new-social-platform">Platform</Label>
            <Select value={newSocialPlatform} onValueChange={setNewSocialPlatform}>
              <SelectTrigger id="new-social-platform" className="w-40">
                <SelectValue placeholder="Select" />
              </SelectTrigger>
              <SelectContent>
                {SOCIAL_PLATFORMS.map((p) => (
                  <SelectItem key={p} value={p} className="capitalize">
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2 flex-1 min-w-[200px]">
            <Label htmlFor="new-social-url">URL</Label>
            <Input id="new-social-url" value={newSocialUrl} onChange={(e) => setNewSocialUrl(e.target.value)} placeholder="https://..." />
          </div>
          <Button variant="outline" onClick={handleAddSocialLink} disabled={addSocialLink.isPending} className="gap-2">
            <Plus className="w-4 h-4" /> Add
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {isDirty && !updateProfile.isPending && <span className="text-sm text-muted-foreground" aria-live="polite">You have unsaved changes</span>}
        {isDirty && (
          <Button type="button" variant="ghost" onClick={() => { setForm(savedRef.current); setLocationErrors({}); }} disabled={updateProfile.isPending}>
            Discard
          </Button>
        )}
        <Button onClick={handleSave} disabled={updateProfile.isPending || !isDirty}>
          {updateProfile.isPending ? "Saving..." : "Save changes"}
        </Button>
      </div>
    </div>
  );
}
