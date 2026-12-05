import { useState } from "react";
import { LocationPicker } from "@/components/ui/location-picker";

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
