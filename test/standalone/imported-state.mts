import type { DurableObjectState } from "@cloudflare/workers-types"
import type { HarnessSessionOptions } from "@checkfu/harnesses"

export const sessionState = (state: DurableObjectState): HarnessSessionOptions["state"] => state
