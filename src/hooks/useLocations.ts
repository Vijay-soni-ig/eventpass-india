import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface CountryOption {
  code: string;
  name: string;
}
export interface StateOption {
  code: string;
  name: string;
}

// The lists never change while the app is open, so each is fetched once and kept.
const FOREVER = { staleTime: Infinity, gcTime: Infinity, retry: 1 } as const;

/** Every country, alphabetical. */
export function useCountries() {
  return useQuery({
    queryKey: ["locations", "countries"],
    queryFn: () => api.get<{ countries: CountryOption[] }>("/api/public/locations/countries").then((r) => r.countries),
    ...FOREVER,
  });
}

/** The states or provinces of a country (empty for a country that has none). */
export function useStates(countryCode: string | undefined) {
  return useQuery({
    queryKey: ["locations", "states", countryCode],
    queryFn: () => api.get<{ states: StateOption[] }>(`/api/public/locations/countries/${countryCode}/states`).then((r) => r.states),
    enabled: !!countryCode,
    ...FOREVER,
  });
}

/** The cities of a state, or of the whole country when `stateCode` is omitted (for a country without states). */
export function useCities(countryCode: string | undefined, stateCode: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["locations", "cities", countryCode, stateCode ?? ""],
    queryFn: () =>
      api
        .get<{ cities: string[] }>(`/api/public/locations/countries/${countryCode}/cities${stateCode ? `?state=${encodeURIComponent(stateCode)}` : ""}`)
        .then((r) => r.cities),
    enabled: !!countryCode && enabled,
    ...FOREVER,
  });
}

/** The state(s) a city sits in, for a form that saved only the city. Empty when the city is not in the list. */
export function useStatesOfCity(countryCode: string | undefined, city: string, enabled = true) {
  const name = city.trim();
  return useQuery({
    queryKey: ["locations", "city-state", countryCode, name.toLowerCase()],
    queryFn: () =>
      api
        .get<{ states: string[] }>(`/api/public/locations/countries/${countryCode}/city-state?city=${encodeURIComponent(name)}`)
        .then((r) => r.states),
    enabled: !!countryCode && !!name && enabled,
    ...FOREVER,
  });
}
