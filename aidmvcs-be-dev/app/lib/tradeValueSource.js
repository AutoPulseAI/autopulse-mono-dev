// Who gives a dealer's customers a trade-in value (Betsy, 19 Nov 2026: "the dealer will be able to decide if autopulse
// will be able to provide values or if we will provide the dealer's link. So in each account, the super admin (us)
// will need to be able to select or flip a switch. Not every dealer will have the same process").
//   dealer_link  the dealer's own Trade Estimate link (AI Settings > Links) - the default, as before
//   autopulse    AutoPulse values from Vehicle Databases (agentic-upsell agent/trade_values.py)
// Stored as dealer_account_information.trade_value_source. Pure; the settings route and the value route use it.
import { stateCode } from "./usStates.js";

export { stateCode };
export const TRADE_VALUE_SOURCES = Object.freeze(["dealer_link", "autopulse"]);

export const tradeValueSource = (dealer) =>
  (dealer?.dealer_account_information?.trade_value_source === "autopulse" ? "autopulse" : "dealer_link");

