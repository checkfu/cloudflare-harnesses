/**
 * @param {import("@cloudflare/workers-types").DurableObjectState<unknown>} state
 * @returns {import("@checkfu/harnesses").HarnessSessionOptions["state"]}
 */
export const sessionState = (state) => state
