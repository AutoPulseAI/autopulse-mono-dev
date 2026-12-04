// How a tester with no knowledge of the CRM finds and runs each test (the user, 28 Nov 2026: "people with no context
// about the platform ... proper URLs and arrow signs ... step by step"; "use Rapidsai only for testing, avoid Victory
// Cars Central and Pristine Mitsubishi"). build-sheet.mjs adds, to every page and test:
//   - the page's exact address on the live site (a link), and the menu path with arrows (catalog.mjs `open`);
//   - a first step that opens that address in the test dealership;
//   - steps and expected results split into bullets (one action / one thing to see per line).

export const SITE = "https://www.autopulse.ai";

// The only dealership testers use. Real dealerships are never touched.
export const TEST_STORE = "Rapidsai";
export const AVOID = ["Victory Cars Central", "Pristine Mitsubishi"];
// The only person who closes a bug, after checking the fix (the user, 28 Nov 2026). Must match QA_LEAD_TESTERS on the server.
export const FINAL_SAY = "Aizaz";

export const TEST_STORE_TEXT = `Test ONLY in the ${TEST_STORE} test dealership. Never open, message, book or change anything in ${AVOID.join(" or ")} (or any other real dealership): those are real customers.`;

// Shown at the top of the checklist, before any test.
export const BEFORE_YOU_START = [
  `Sign in at ${SITE}/dealer with the ${TEST_STORE} login from the lead developer.`,
  `Check the store name in the top bar says ${TEST_STORE}. If it says ${AVOID.join(" or ")}: stop → click the store name → pick ${TEST_STORE}.`,
  `Use only ${TEST_STORE}'s test leads and customers. Never type a real customer's phone or email.`,
  "Type your name at the top right of this sheet (results are saved under it).",
  "Each test: Go to (click the address) → Steps (in order) → Expected. Different from Expected = Fail + what you saw + a screenshot (click the test, Ctrl+V). Cannot test = Blocked + why.",
  `"Super admin only" tests: ${SITE}/admin → super admin login → Dealers → ${TEST_STORE} → Login as.`,
  `Bugs: your Fail opens it → the developer fixes it and marks Fixed → only ${FINAL_SAY} re-tests and closes it. Failing again reopens it.`,
];

// Pages that open one record (their address has an id): how a tester gets one, from the list page.
export const RECORD_PAGES = {
  "dealer/customers/[id]": "click any test customer's name",
  "admin/pages/[id]/edit": "press Edit on any page",
};

// "dealer/customers/[id]" -> { url, how } ; menus (…/_menu) -> null.
export function pageAddress(id) {
  if (/\/_menu$/.test(id)) return null;
  if (id === "home") return { url: `${SITE}/`, how: null };
  if (!id.includes("[")) return { url: `${SITE}/${id}`, how: null };
  // Public pages opened from a link the customer gets (booking, chat window): no list to start from.
  if (!/^(dealer|admin)\//.test(id)) return null;
  const list = id.slice(0, id.indexOf("/[")).replace(/\/$/, "");
  return { url: `${SITE}/${list}`, how: RECORD_PAGES[id] || "open one of the records in the list" };
}

// A step or an expected result written as one long line: one bullet per part ("a; b; c" -> [a, b, c]).
export function bullets(text) {
  return String(text || "").split(/;\s+(?![^()]*\))/).map((s) => s.trim().replace(/\.$/, "")).filter(Boolean);
}
