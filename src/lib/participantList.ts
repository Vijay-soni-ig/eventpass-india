import type { EventParticipant, ParticipantType } from "@/hooks/organizer/useEventParticipants";

export type ParticipantModule = "PARTICIPANTS" | "SPEAKERS" | "SPONSORS" | "VENDORS" | "PARTNERS";

export const MODULE_LABEL: Record<ParticipantModule, string> = {
  PARTICIPANTS: "Participants",
  SPEAKERS: "Speakers",
  SPONSORS: "Sponsors",
  VENDORS: "Vendors",
  PARTNERS: "Partners",
};

/** Staff live in the shared Participants module; every other type has its own. */
export const MODULE_FOR_TAB: Record<ParticipantType, ParticipantModule> = {
  PARTICIPANT: "PARTICIPANTS",
  SPEAKER: "SPEAKERS",
  SPONSOR: "SPONSORS",
  VENDOR: "VENDORS",
  PARTNER: "PARTNERS",
  STAFF: "PARTICIPANTS",
};

export const TAB_LABEL: Record<ParticipantType, string> = {
  PARTICIPANT: "All",
  SPEAKER: "Speakers",
  SPONSOR: "Sponsors",
  VENDOR: "Vendors",
  PARTNER: "Partners",
  STAFF: "Staff",
};

/** One person of the tab, for buttons and messages: "Add speaker", "Speaker added". */
export const TAB_NOUN: Record<ParticipantType, string> = {
  PARTICIPANT: "participant",
  SPEAKER: "speaker",
  SPONSOR: "sponsor",
  VENDOR: "vendor",
  PARTNER: "partner",
  STAFF: "staff member",
};

const TYPE_LABEL: Record<EventParticipant["participantType"], string> = {
  SPEAKER: "Speaker",
  SPONSOR: "Sponsor",
  VENDOR: "Vendor",
  PARTNER: "Partner",
  STAFF: "Staff",
  CUSTOM: "Participant",
};

const MODULE_FOR_TYPE: Record<EventParticipant["participantType"], ParticipantModule> = {
  SPEAKER: "SPEAKERS",
  SPONSOR: "SPONSORS",
  VENDOR: "VENDORS",
  PARTNER: "PARTNERS",
  STAFF: "PARTICIPANTS",
  CUSTOM: "PARTICIPANTS",
};

/** What kind of participant a row is, for the All tab where every kind is listed together. */
export function participantTypeLabel(participant: Pick<EventParticipant, "participantType" | "customType">): string {
  if (participant.participantType === "CUSTOM" && participant.customType) return participant.customType;
  return TYPE_LABEL[participant.participantType];
}

/** The tab to open: the first one whose module is on, so a page with only Speakers on doesn't open on a disabled tab. */
export function firstEnabledTab(tabs: readonly ParticipantType[], enabled: ReadonlySet<string>): ParticipantType {
  return tabs.find((tab) => enabled.has(MODULE_FOR_TAB[tab])) ?? tabs[0];
}

/**
 * Why a participant is not on the public event page, or null when it is. Mirrors the public directory: active,
 * marked public, not staff, and its own module on.
 */
export function hiddenFromEventPage(
  participant: Pick<EventParticipant, "participantType" | "isPublic" | "status">,
  enabled: ReadonlySet<string>
): string | null {
  if (participant.status === "ARCHIVED") return null;
  if (participant.participantType === "STAFF") return "Staff are never shown on the event page";
  if (participant.status !== "ACTIVE") return "Inactive, so not on the event page";
  if (!participant.isPublic) return "Not on the event page";
  const module = MODULE_FOR_TYPE[participant.participantType];
  if (!enabled.has(module)) return `Not on the event page while ${MODULE_LABEL[module]} is off`;
  return null;
}
