import { useEffect, useState } from "react";
import { LocationPicker } from "@/components/ui/location-picker";
import { useCountries, useStatesOfCity } from "@/hooks/useLocations";

interface CityPickerProps {
  /** The saved city name. Only the city is stored; country and state are just how you find it. */
  value: string;
  onChange: (city: string) => void;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  idPrefix?: string;
  className?: string;
  /** Where the search starts. */
  defaultCountry?: string;
}

/**
 * For forms that keep only a city (events, exhibitions). Pick the country and state to narrow the list, then the
 * city, typing to search. A city saved earlier shows as it is, even before a state is chosen.
 */
export function CityPicker({ value, onChange, required, disabled, error, idPrefix = "city", className, defaultCountry = "India" }: CityPickerProps) {
  const [country, setCountry] = useState(defaultCountry);
  const [state, setState] = useState("");
  // Only the city is saved, so on opening a saved record the state is looked up from it. It is filled in only when
  // the city sits in exactly one state of the chosen country; an ambiguous or unknown city leaves the state empty.
  const countries = useCountries();
  const countryCode = countries.data?.find((c) => c.name.toLowerCase() === country.trim().toLowerCase())?.code;
  const found = useStatesOfCity(countryCode, value, !state);
  useEffect(() => {
    if (!state && found.data && found.data.length === 1) setState(found.data[0]);
  }, [found.data, state]);
  return (
    <LocationPicker
      className={className}
      idPrefix={idPrefix}
      disabled={disabled}
      required={{ city: required }}
      errors={{ city: error }}
      value={{ country, state, city: value }}
      onChange={(next) => {
        setCountry(next.country);
        setState(next.state);
        onChange(next.city);
      }}
    />
  );
}
