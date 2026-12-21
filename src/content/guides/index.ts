import type { Guide } from "./types";
import { runATradeShow } from "./runATradeShow";
import { sellExhibitionStalls } from "./sellExhibitionStalls";
import { sellEventTickets } from "./sellEventTickets";

export type { Guide, GuideBlock, GuideLink, GuideStatus } from "./types";

/** Every guide, newest first within the list. Order here is the order on /guides. */
export const GUIDES: Guide[] = [runATradeShow, sellExhibitionStalls, sellEventTickets];
