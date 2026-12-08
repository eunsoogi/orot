/** Process-lifetime record that a failed encrypted storage open could not
 * confirm physical closure of its connection. `openLocalStorage` then keeps
 * refusing every successor until the process restarts, by design, while it
 * rethrows the original failure. This flag only lets the opt-in startup
 * diagnostics name that state; it grants or blocks nothing, carries no data,
 * and is never reset because the refusal it describes is not reset either. */
let retirementUnconfirmed = false;

export function noteCanonicalRetirementUnconfirmed() {
  retirementUnconfirmed = true;
}

export function isCanonicalRetirementUnconfirmed() {
  return retirementUnconfirmed;
}
