/**
 * Short, original city notes for the /events/in/:city landing pages: where events are usually held and what to plan
 * for. Written for ExhibitTix from public venue listings (trade-show directories, venue and operator sites), with only
 * facts that do not go stale (venue names and areas): no capacities, dates or counts. Cities not listed here get
 * only the generated, data-driven copy.
 */
export interface CityGuide {
  /** Venues commonly used for fairs, expos and conferences, with their area. */
  venues: string[];
  /** One or two paragraphs shown under the event list. */
  paragraphs: string[];
}

export const CITY_GUIDES: Record<string, CityGuide> = {
  ahmedabad: {
    venues: ["Gujarat University Convention and Exhibition Centre (GUCEC)", "Mahatma Mandir, Gandhinagar", "Helipad Exhibition Centre, Gandhinagar"],
    paragraphs: [
      "Ahmedabad's fairs and expos are mostly held at the Gujarat University Convention and Exhibition Centre (GUCEC), with the larger national shows going to the Gandhinagar side of the metro area, at Mahatma Mandir and the Helipad Exhibition Centre.",
      "Check the venue before you book travel: Gandhinagar is a separate city about half an hour away from central Ahmedabad, so allow extra time on the day of a big show.",
    ],
  },
  gandhinagar: {
    venues: ["Mahatma Mandir Convention and Exhibition Centre", "Helipad Exhibition Centre"],
    paragraphs: [
      "Gandhinagar is Gujarat's capital and one of western India's main exhibition destinations, anchored by the Mahatma Mandir Convention and Exhibition Centre and the Helipad Exhibition Centre.",
      "Many visitors stay in Ahmedabad and travel in for the day, so check the venue address and plan your journey in advance.",
    ],
  },
  mumbai: {
    venues: ["Bombay Exhibition Centre (NESCO), Goregaon", "Jio World Convention Centre, Bandra Kurla Complex"],
    paragraphs: [
      "Mumbai's trade fairs and consumer expos are mostly held at the Bombay Exhibition Centre (NESCO) in Goregaon, while conferences and large launches often use the Jio World Convention Centre in Bandra Kurla Complex.",
      "The two venues are on opposite sides of the city. Look at the venue line on each event before you plan how to get there, and leave extra time at peak hours.",
    ],
  },
  delhi: {
    venues: ["Bharat Mandapam, Pragati Maidan", "Yashobhoomi (India International Convention and Expo Centre), Dwarka", "India Expo Centre and Mart, Greater Noida"],
    paragraphs: [
      "Delhi and the National Capital Region have three main exhibition hubs: Bharat Mandapam at Pragati Maidan in central Delhi, Yashobhoomi in Dwarka near the airport, and the India Expo Centre and Mart in Greater Noida.",
      "They are far apart. Check which one an event uses and which metro line or road reaches it before you go.",
    ],
  },
  bengaluru: {
    venues: ["Bengaluru International Exhibition Centre (BIEC), Tumakuru Road", "KTPO Trade Centre, Whitefield"],
    paragraphs: [
      "Bengaluru's large industrial and technology expos are held at the Bengaluru International Exhibition Centre (BIEC) on Tumakuru Road, with the KTPO Trade Centre in Whitefield hosting many mid-sized fairs.",
      "The two venues are on opposite sides of the city, so check the venue on the event page and allow plenty of travel time on show days.",
    ],
  },
  hyderabad: {
    venues: ["HITEX Exhibition Centre, Madhapur", "Hyderabad International Convention Centre (HICC)"],
    paragraphs: [
      "Hyderabad's exhibitions are centred on the HITEX Exhibition Centre in Madhapur, in the Hi-Tech City area, which also hosts conferences next to the Hyderabad International Convention Centre.",
      "Because the main venues sit close together in one part of the city, it is easy to visit more than one event in a day.",
    ],
  },
  chennai: {
    venues: ["Chennai Trade Centre, Nandambakkam"],
    paragraphs: [
      "Chennai's fairs, expos and trade shows are mostly held at the Chennai Trade Centre in Nandambakkam, run by the Tamil Nadu Trade Promotion Organisation.",
      "The centre is a good distance from the city's central areas, so check road and metro connections to Nandambakkam when you plan your visit.",
    ],
  },
  kolkata: {
    venues: ["Biswa Bangla Convention Centre, New Town", "Milan Mela, Salt Lake"],
    paragraphs: [
      "Kolkata's large conventions and exhibitions are held at the Biswa Bangla Convention Centre in New Town, while the Milan Mela ground in Salt Lake is a long-standing home of fairs.",
      "New Town and Salt Lake are both on the eastern side of the city. Check the venue on the event page and plan your route before you leave.",
    ],
  },
  pune: {
    venues: ["Pune International Exhibition and Convention Centre (PIECC), Moshi"],
    paragraphs: [
      "Pune's larger exhibitions are held at the Pune International Exhibition and Convention Centre (PIECC) in Moshi, on the northern edge of the city.",
      "Moshi is some distance from the city centre. Check how you will get there, and whether the event offers parking, before you book.",
    ],
  },
  jaipur: {
    venues: ["Jaipur Exhibition and Convention Centre (JECC), Sitapura"],
    paragraphs: [
      "Jaipur's trade fairs, especially for handicrafts, jewellery and textiles, are mostly held at the Jaipur Exhibition and Convention Centre (JECC) in Sitapura.",
      "Sitapura is on the southern side of the city, near the airport, so allow time for the journey from the old city.",
    ],
  },
  kochi: {
    venues: ["Lulu Bolgatty International Convention Centre, Bolgatty Island", "Adlux International Convention and Exhibition Centre, Angamaly"],
    paragraphs: [
      "Kochi's conferences and expos use the Lulu Bolgatty International Convention Centre on Bolgatty Island, and larger shows are held at the Adlux International Convention and Exhibition Centre in Angamaly.",
      "Angamaly is closer to the airport than to the city centre. Check the venue line on the event page and plan how you will get there.",
    ],
  },
  goa: {
    venues: ["Dr. Shyama Prasad Mukherjee Indoor Stadium, Taleigao", "Kala Academy, Panaji"],
    paragraphs: [
      "In Goa, many fairs, expos and cultural events are held in and around Panaji, including the Dr. Shyama Prasad Mukherjee Indoor Stadium in Taleigao and the Kala Academy.",
      "Travel in Goa can be slow in peak tourist season, so check the venue address and leave extra time.",
    ],
  },
};

export function cityGuideFor(cityName: string | null): CityGuide | null {
  if (!cityName) return null;
  return CITY_GUIDES[cityName.trim().toLowerCase().replace(/\s+/g, "-")] ?? null;
}
