import { useMemo } from "react";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useCities, useCountries, useStates } from "@/hooks/useLocations";
import { cn } from "@/lib/utils";

export interface LocationValue {
  country: string;
  state: string;
  city: string;
}

export interface LocationPickerProps {
  value: LocationValue;
  onChange: (value: LocationValue) => void;
  disabled?: boolean;
  /** Prefix for element ids, so several pickers on one page do not clash. */
  idPrefix?: string;
  /** Which of the three to show. All by default. */
  fields?: Partial<Record<keyof LocationValue, boolean>>;
  /** A star after the label and the field marked as required. */
  required?: Partial<Record<keyof LocationValue, boolean>>;
  /** Messages to show under a field. */
  errors?: Partial<Record<keyof LocationValue, string>>;
  className?: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Country, then state, then city, each a dropdown you can type into. Choosing a country lists only its states;
 * choosing a state lists only its cities. A town the list does not know can still be typed in. Values are plain names
 * ("India", "Gujarat", "Ahmedabad"), so saved data and older records keep working as they are.
 */
export function LocationPicker({ value, onChange, disabled, idPrefix = "location", fields, required, errors, className }: LocationPickerProps) {
  const show = { country: true, state: true, city: true, ...fields };
  const countries = useCountries();
  const countryList = useMemo(() => countries.data ?? [], [countries.data]);
  const country = countryList.find((c) => same(c.name, value.country));

  const states = useStates(country?.code);
  const stateList = useMemo(() => states.data ?? [], [states.data]);
  const state = stateList.find((s) => same(s.name, value.state));
  // A country with no states (a city-state, a small territory) goes straight from country to city.
  const countryHasStates = !!country && (states.isLoading || stateList.length > 0);

  const citiesEnabled = !!country && (state ? true : states.isSuccess && stateList.length === 0);
  const cities = useCities(country?.code, state?.code, citiesEnabled);
  const cityOptions = useMemo(() => (cities.data ?? []).map((name) => ({ value: name, label: name })), [cities.data]);

  const countryOptions = useMemo(() => countryList.map((c) => ({ value: c.name, label: c.name, keywords: [c.code] })), [countryList]);
  const stateOptions = useMemo(() => stateList.map((s) => ({ value: s.name, label: s.name, keywords: [s.code] })), [stateList]);

  const label = (text: string, field: keyof LocationValue, id: string) => (
    <Label htmlFor={id}>
      {text}
      {required?.[field] ? " *" : ""}
    </Label>
  );
  const error = (field: keyof LocationValue, id: string) =>
    errors?.[field] ? (
      <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
        {errors[field]}
      </p>
    ) : null;

  const countryId = `${idPrefix}-country`;
  const stateId = `${idPrefix}-state`;
  const cityId = `${idPrefix}-city`;

  return (
    <div className={cn("grid gap-4 sm:grid-cols-3", className)}>
      {show.country && (
        <div className="space-y-1.5">
          {label("Country", "country", countryId)}
          <SearchableSelect
            id={countryId}
            aria-label="Country"
            aria-invalid={!!errors?.country}
            value={value.country}
            onValueChange={(name) => onChange({ country: name, state: "", city: "" })}
            options={countryOptions}
            placeholder="Select country"
            searchPlaceholder="Search countries"
            emptyText="No country matches."
            loading={countries.isLoading}
            disabled={disabled}
            showUnknownValue
          />
          {error("country", countryId)}
        </div>
      )}

      {show.state && (
        <div className="space-y-1.5">
          {label("State", "state", stateId)}
          <SearchableSelect
            id={stateId}
            aria-label="State"
            aria-invalid={!!errors?.state}
            value={value.state}
            onValueChange={(name) => onChange({ ...value, state: name, city: "" })}
            options={stateOptions}
            placeholder={!country ? "Choose a country first" : states.isSuccess && stateList.length === 0 ? "No states here" : "Select state"}
            searchPlaceholder="Search states"
            emptyText="No state matches."
            loading={states.isLoading}
            disabled={disabled || !country || (states.isSuccess && stateList.length === 0)}
            showUnknownValue
          />
          {error("state", stateId)}
        </div>
      )}

      {show.city && (
        <div className="space-y-1.5">
          {label("City", "city", cityId)}
          <SearchableSelect
            id={cityId}
            aria-label="City"
            aria-invalid={!!errors?.city}
            value={value.city}
            onValueChange={(name) => onChange({ ...value, city: name })}
            options={cityOptions}
            placeholder={!country ? "Choose a country first" : countryHasStates && !state ? "Choose a state first" : "Select city"}
            searchPlaceholder="Search or type a city"
            emptyText="No city matches."
            loading={cities.isLoading && citiesEnabled}
            disabled={disabled || !country || (countryHasStates && !state)}
            // Small towns are missing from any list; typing one is allowed.
            allowCustom
            showUnknownValue
          />
          {error("city", cityId)}
        </div>
      )}
    </div>
  );
}
