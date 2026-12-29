import { Link } from "react-router-dom";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useRef, useState } from "react";
import { Building2, Upload, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ProgressRing } from "@/components/ui/progress-ring";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { getExhibitorProfileCompletion } from "@/lib/exhibitorProfile";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "sonner";
import { BrochureCard } from "@/components/exhibitor/BrochureCard";
import { useBusiness, useUpdateBusiness, useUploadLogo } from "@/hooks/exhibitor/useBusiness";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { getKycMeta } from "@/lib/exhibitorKyc";
import { DirectoryListingCard } from "@/components/exhibitor/DirectoryListingCard";
import { FeaturedExhibitorCard } from "@/components/exhibitor/FeaturedExhibitorCard";

export default function CompanyProfile() {
  const { data: business, isLoading, isError, isSelectionRequired, refetch } = useBusiness();
  const { user } = useAuth();
  const canManage = (user?.userType === "exhibitor" && user.roles.exhibitor.length === 0) || hasExhibitorPermissionForBusiness(user?.roles, business?.id, "exhibitorBusiness:manage");
  const updateBusiness = useUpdateBusiness();
  const uploadLogo = useUploadLogo();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previousBusinessId = useRef<string | null>(null);

  const [saveAttempted, setSaveAttempted] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [formData, setFormData] = useState({
    companyName: "",
    businessType: "",
    address: "",
    gst: "",
    pan: "",
    website: "",
    products: "",
  });

  useEffect(() => {
    if (!business) return;
    const businessChanged = previousBusinessId.current !== business.id;
    previousBusinessId.current = business.id;
    if (businessChanged) {
      setIsDirty(false);
      setSaveAttempted(false);
    }
    if (businessChanged || !isDirty) {
      setFormData({
        companyName: business.companyName ?? "",
        businessType: business.businessType ?? "",
        address: business.address ?? "",
        gst: business.gst ?? "",
        pan: business.pan ?? "",
        website: business.website ?? "",
        products: business.products ?? "",
      });
    }
  }, [business, isDirty]);

  const latestForm = useRef(formData);
  latestForm.current = formData;

  const items = [
    { label: "Company name", done: !!formData.companyName.trim() },
    { label: "Business type", done: !!formData.businessType.trim() },
    { label: "Address", done: !!formData.address.trim() },
    { label: "Logo upload", done: !!business?.logoUrl },
  ];
  const completion = getExhibitorProfileCompletion({
    companyName: formData.companyName,
    businessType: formData.businessType,
    address: formData.address,
    logoUrl: business?.logoUrl ?? null,
  });

  const handleSave = () => {
    setSaveAttempted(true);
    const missingFields = [
      !formData.companyName.trim() && "Company name",
      !formData.businessType.trim() && "Business type",
      !formData.address.trim() && "Business Address",
    ].filter((field): field is string => Boolean(field));

    if (missingFields.length > 0) {
      toast.error(`Please complete the required fields: ${missingFields.join(", ")}.`);
      return;
    }

    updateBusiness.mutate(formData, {
      onSuccess: () => {
        // Anything typed while it was saving is kept, not replaced by what was saved.
        if (latestForm.current === formData) setIsDirty(false);
        toast.success("Profile updated successfully");
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update profile"),
    });
  };

  const handleLogoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      toast.error("Choose a PNG, JPG, or WebP image.");
      input.value = "";
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Logo must be 2MB or smaller.");
      input.value = "";
      return;
    }

    uploadLogo.mutate(file, {
      onSuccess: () => toast.success("Logo uploaded"),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to upload logo"),
      onSettled: () => {
        input.value = "";
      },
    });
  };

  if (isSelectionRequired) return <div className="space-y-4"><Link to="/exhibitor-dashboard/business" className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">← Back to My Business</Link><div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">Choose an active business from the selector above to view and edit its company profile.</div></div>;
  if (isLoading) return <LoadingState label="Loading company profile..." />;
  if (isError) {
    return <ErrorState description="Couldn't load your company profile." onRetry={() => refetch()} />;
  }
  if (!canManage) return <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">Only business owners and administrators can manage company profile details.</div>;

  return (
    <div className="space-y-6">
      <Link to="/exhibitor-dashboard/business" className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">← Back to My Business</Link>
      <PageHeader
        title="Company profile" description="Manage your company information and branding"
        actions={
          <>
            <StatusBadge
          status={getKycMeta(business?.kycWorkflowStatus).badge}
          label={`KYC: ${getKycMeta(business?.kycWorkflowStatus).label}`}
        />
          </>
        }
      />

      {/* Progress Card */}
      <div className="bg-card border border-border rounded-xl p-6 flex items-center gap-6">
        <ProgressRing value={completion} size={100} />
        <div className="flex-1">
          <h3 className="font-semibold mb-2">Profile completion</h3>
          <p className="text-sm text-muted-foreground mb-4">
            Complete your profile to help organizers learn more about your business.
          </p>
          <div className="flex gap-4 text-sm flex-wrap">
            {items.map((item) => (
              <span
                key={item.label}
                className={`flex items-center gap-1.5 ${item.done ? "" : "text-muted-foreground"}`}
              >
                {item.done ? <Check className="w-4 h-4 text-success-ink" /> : "○"} {item.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Form */}
      <div className="bg-card border border-border rounded-xl p-6 space-y-6">
        <h3 className="font-semibold flex items-center gap-2">
          <Building2 className="w-5 h-5 text-primary" />
          Business information
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <Label htmlFor="name">Company name *</Label>
            <Input
              id="name"
              required
              aria-invalid={saveAttempted && !formData.companyName.trim()}
              value={formData.companyName}
              onChange={(e) => { setIsDirty(true); setFormData((prev) => ({ ...prev, companyName: e.target.value })); }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="type">Business type *</Label>
            <Select
              value={formData.businessType}
              onValueChange={(v) => { setIsDirty(true); setFormData((prev) => ({ ...prev, businessType: v })); }}
            >
              <SelectTrigger aria-label="Business type" aria-invalid={saveAttempted && !formData.businessType.trim()}>
                <SelectValue placeholder="Select type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Private Limited">Private limited</SelectItem>
                <SelectItem value="LLP">LLP</SelectItem>
                <SelectItem value="Proprietorship">Proprietorship</SelectItem>
                <SelectItem value="Partnership">Partnership</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="address">Business Address *</Label>
            <Input
              id="address"
              required
              aria-invalid={saveAttempted && !formData.address.trim()}
              value={formData.address}
              onChange={(e) => { setIsDirty(true); setFormData((prev) => ({ ...prev, address: e.target.value })); }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="gst">GST Number (Optional)</Label>
            <Input
              id="gst"
              value={formData.gst}
              onChange={(e) => { setIsDirty(true); setFormData((prev) => ({ ...prev, gst: e.target.value })); }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pan">PAN Number (Optional)</Label>
            <Input
              id="pan"
              value={formData.pan}
              onChange={(e) => { setIsDirty(true); setFormData((prev) => ({ ...prev, pan: e.target.value })); }}
            />
          </div>

          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="products">What you exhibit</Label>
            <Input
              id="products"
              value={formData.products}
              maxLength={400}
              placeholder="e.g. LED lighting, Solar panels, Batteries"
              aria-describedby="products-hint"
              onChange={(e) => { setIsDirty(true); setFormData((prev) => ({ ...prev, products: e.target.value })); }}
            />
            <p id="products-hint" className="text-sm text-muted-foreground">Up to 8, with a comma between them. Visitors see this at events where you are confirmed, and can find your stall by it.</p>
          </div>

          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="website">Website</Label>
            <Input
              id="website"
              type="url"
              value={formData.website}
              onChange={(e) => { setIsDirty(true); setFormData((prev) => ({ ...prev, website: e.target.value })); }}
            />
          </div>
        </div>

        {/* Logo Upload */}
        <div className="border-t border-border pt-6">
          <h3 className="font-semibold mb-4">Brand assets</h3>
          <div className="flex items-start gap-6">
            <div className="w-24 h-24 rounded-xl border-2 border-dashed border-border flex items-center justify-center bg-secondary/50 overflow-hidden">
              {business?.logoUrl ? (
                <img src={business.logoUrl} alt="Logo" className="w-full h-full object-contain rounded-xl" />
              ) : (
                <Upload className="w-8 h-8 text-muted-foreground" />
              )}
            </div>
            <div>
              <p className="font-medium mb-1">Company Logo</p>
              <p className="text-sm text-muted-foreground mb-3">
                Upload a logo for your company. PNG, JPG, or WebP, max 2MB.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Company logo file"
                data-testid="company-logo-input"
                className="hidden"
                onChange={handleLogoSelect}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadLogo.isPending}
              >
                <Upload className="w-4 h-4 mr-2" />
                {uploadLogo.isPending ? "Uploading..." : "Upload logo"}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {business && <BrochureCard brochureUrl={business.brochureUrl} canManage={canManage} />}
      {business && <DirectoryListingCard business={business} canManage={canManage} />}
      {business && <FeaturedExhibitorCard business={business} canManage={canManage} />}

      {/* Actions */}
      <div className="flex justify-end gap-3">
        <Button
          variant="outline"
          onClick={() => {
            setSaveAttempted(false);
            setIsDirty(false);
            setFormData({
              companyName: business?.companyName ?? "",
              businessType: business?.businessType ?? "",
              address: business?.address ?? "",
              gst: business?.gst ?? "",
              pan: business?.pan ?? "",
              website: business?.website ?? "",
              products: business?.products ?? "",
            });
          }}
        >
          Cancel
        </Button>
        <Button onClick={handleSave} disabled={isLoading || updateBusiness.isPending}>
          {updateBusiness.isPending ? "Saving..." : "Save changes"}
        </Button>
      </div>
    </div>
  );
}
