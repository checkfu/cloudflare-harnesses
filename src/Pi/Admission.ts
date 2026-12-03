import { NonEmptyString, PositiveInt, ProviderCredentialId } from "@checkfu/sdk/Schemas"
import * as Schema from "effect/Schema"

export const PiAdmittedExecution = Schema.Struct({
	turn: PositiveInt,
	operationId: NonEmptyString,
	segment: PositiveInt,
	modelCredential: Schema.optionalKey(
		Schema.Struct({
			id: ProviderCredentialId,
			provider: NonEmptyString,
		}),
	),
})
export type PiAdmittedExecution = typeof PiAdmittedExecution.Type

export const MCP_TURN_KEY = "mcp-turn"
