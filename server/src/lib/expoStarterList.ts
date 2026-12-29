/**
 * Gujarat expos to start the calendar with. Every date and venue below was read on the expo's own website on
 * CHECKED_ON; expos whose own site could not be read were left out. They are added as drafts, so a person looks at
 * each one before the public sees it.
 */
export const CHECKED_ON = "2026-12-29";

export interface StarterExpo {
  name: string;
  startDate: string;
  endDate: string;
  venue: string;
  city: string;
  organizerName: string | null;
  summary: string;
  url: string;
  categorySlug: string;
}

const HELIPAD = "Helipad Exhibition Centre";
const SIECC = "Surat International Exhibition and Convention Centre (SIECC)";

export const STARTER_EXPOS: StarterExpo[] = [
  { name: "Asia Labex", startDate: "2027-01-21", endDate: "2027-01-23", venue: `${HELIPAD}, Halls 1 and 2`, city: "Gandhinagar", organizerName: null, summary: "Laboratory technology, analysis, biotechnology, research instruments and chemicals.", url: "https://www.asialabex.com/", categorySlug: "science-and-tech" },
  { name: "Food & Beverages Expo", startDate: "2027-01-23", endDate: "2027-01-25", venue: SIECC, city: "Surat", organizerName: "Southern Gujarat Chamber of Commerce and Industry (SGCCI)", summary: "Food and drink brands and suppliers.", url: "https://www.sgcci.in/", categorySlug: "food-and-beverage" },
  { name: "EngiExpo Surat", startDate: "2027-02-06", endDate: "2027-02-08", venue: "Vanita Vishram Ground", city: "Surat", organizerName: null, summary: "Industrial machinery and engineering.", url: "https://engiexpo.com/", categorySlug: "manufacturing-and-industry" },
  { name: "Food Mech Asia", startDate: "2027-02-12", endDate: "2027-02-15", venue: "Vanita Vishram Ground, Athwa Gate", city: "Surat", organizerName: "Janki Corporation", summary: "Food processing and packaging machinery, bakery and dairy equipment, cold chain and commercial kitchens.", url: "https://www.foodmechasia.com/", categorySlug: "food-and-beverage" },
  { name: "SITEX, Surat International Textile Expo", startDate: "2027-02-20", endDate: "2027-02-22", venue: SIECC, city: "Surat", organizerName: "Southern Gujarat Chamber of Commerce and Industry (SGCCI)", summary: "Textile machinery: spinning, weaving, knitting, embroidery and garment making.", url: "https://sitex.sgcci.in/", categorySlug: "manufacturing-and-industry" },
  { name: "The smarter E India", startDate: "2027-03-09", endDate: "2027-03-11", venue: HELIPAD, city: "Gandhinagar", organizerName: null, summary: "Solar, energy storage and electric mobility, with Intersolar India, ees India and Power2Drive India.", url: "https://www.thesmartere.in/home", categorySlug: "energy" },
  { name: "PharmaTech Expo Gandhinagar", startDate: "2027-08-05", endDate: "2027-08-07", venue: HELIPAD, city: "Gandhinagar", organizerName: null, summary: "Pharma machinery and laboratory equipment.", url: "https://www.pharmatechexpo.com/", categorySlug: "healthcare" },
  { name: "Agri Asia", startDate: "2027-09-10", endDate: "2027-09-12", venue: HELIPAD, city: "Gandhinagar", organizerName: "Radeecal Communications", summary: "Farming technology, with dairy, livestock and poultry shows alongside.", url: "https://agriasia.in/", categorySlug: "agriculture-and-farming" },
  { name: "HBLF Show", startDate: "2027-09-10", endDate: "2027-09-13", venue: HELIPAD, city: "Gandhinagar", organizerName: null, summary: "Hardware, building materials, laminates, modular kitchens, furniture and lighting.", url: "https://www.hblfshow.com/", categorySlug: "real-estate-and-construction" },
  { name: "EngiExpo Rajkot", startDate: "2027-11-21", endDate: "2027-11-24", venue: "NSIC Ground, Aji Industrial Estate", city: "Rajkot", organizerName: null, summary: "Industrial machinery and engineering.", url: "https://engiexpo.com/", categorySlug: "manufacturing-and-industry" },
  { name: "EngiExpo Vadodara", startDate: "2028-02-05", endDate: "2028-02-07", venue: "Anusuya Leprosy Ground, Ajwa Road", city: "Vadodara", organizerName: null, summary: "Industrial machinery and engineering.", url: "https://engiexpo.com/", categorySlug: "manufacturing-and-industry" },
];
