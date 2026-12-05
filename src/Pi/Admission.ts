import { NonEmptyString, PositiveInt } from "@checkfu/sdk/Schemas"
import * as Schema from "effect/Schema"
import { CredentialReference } from "../Providers/Credentials.ts"

export const PiAdmittedExecution = Schema.Struct({
	turn: PositiveInt,
	operationId: NonEmptyString,
	segment: PositiveInt,
	modelCredential: Schema.optionalKey(
		Schema.Struct({
			id: CredentialReference,
			provider: NonEmptyString,
		}),
	),
})
export type PiAdmittedExecution = typeof PiAdmittedExecution.Type

export const MCP_TURN_KEY = "mcp-turn"
