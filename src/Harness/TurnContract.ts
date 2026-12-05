import { AgentEffort } from "../Protocol/ModelEffort.ts"
import { PublishedTurn } from "../Protocol/PublishedTurn.ts"
import {
	EnvironmentNetworking,
	MAX_THINKING_TEXT_LENGTH,
	NonEmptyString,
} from "@checkfu/sdk/Schemas"
import { MAX_MESSAGE_TEXT_LENGTH } from "../Protocol/Limits.ts"
import { AgentToolsText, McpServerBinding } from "../Protocol/Connectors.ts"
import { BuiltinTools } from "../Protocol/BuiltinTools.ts"
import { ModelStopReason, TurnInterrupted } from "../Protocol/TurnStops.ts"
import {
	ModelReplyBlockLengths,
	ModelUsage,
	ToolEvent,
	Unattended,
} from "../Protocol/SessionFields.ts"
import { CredentialReference } from "../Providers/Credentials.ts"
import * as Schema from "effect/Schema"

const TURN_OPERATION_PREFIX = "turn:"

export const turnOperationId = (turn: number): string => `${TURN_OPERATION_PREFIX}${turn}`

export const McpTurn = Schema.Struct({
	servers: Schema.Array(McpServerBinding),
	networking: Schema.NullOr(EnvironmentNetworking),
})
export type McpTurn = typeof McpTurn.Type

export { AgentEffort } from "../Protocol/ModelEffort.ts"

/** Use one operation ID per numbered turn and reuse it when retrying that turn. */
export const HarnessTurnRequest = Schema.Struct({
	harness: Schema.optionalKey(NonEmptyString),
	repliesOnly: Schema.optionalKey(Schema.Literal(true)),
	modelCredentialId: Schema.optionalKey(CredentialReference),
	operationId: Schema.String,
	turn: Schema.Finite,
	provider: Schema.String.check(Schema.isMinLength(1)),
	modelId: Schema.String,
	effort: Schema.optionalKey(AgentEffort),
	system: Schema.NullOr(Schema.String),
	systemContext: Schema.optionalKey(Schema.String),
	unattended: Schema.optionalKey(Unattended),
	text: Schema.String,
	unpublishedOperationIds: Schema.Array(Schema.String),
	published: Schema.optionalKey(Schema.Array(PublishedTurn)),
	mcp: Schema.optionalKey(McpTurn),
	tools: Schema.optionalKey(AgentToolsText),
	builtins: Schema.optionalKey(BuiltinTools),
})
export type HarnessTurnRequest = typeof HarnessTurnRequest.Type

export const HarnessTurnReply = Schema.Struct({
	response_started_at: Schema.optionalKey(Schema.Int),
	thinking: Schema.NullOr(Schema.String.check(Schema.isMaxLength(MAX_THINKING_TEXT_LENGTH))),
	truncated: Schema.optionalKey(Schema.Literal(true)),
	text: Schema.String.check(Schema.isMaxLength(MAX_MESSAGE_TEXT_LENGTH)),
	text_block_lengths: Schema.optionalKey(ModelReplyBlockLengths),
	...ModelUsage.fields,
	stop_reason: ModelStopReason,
})

export const HarnessTurnFailed = Schema.TaggedStruct("TurnFailed", {
	error_type: Schema.String,
	message: Schema.String,
	terminal: Schema.Boolean,
	model_usage: Schema.optionalKey(ModelUsage),
})

export const HarnessParkedCall = Schema.Struct({
	tool_use_id: Schema.String,
	awaits: Schema.Literals(["confirmation", "result"]),
	name: Schema.String,
	mcp_server_name: Schema.String,
	input: Schema.JsonObject,
})
export type HarnessParkedCall = typeof HarnessParkedCall.Type

export const HarnessPausedTurn = Schema.Struct({
	ok: Schema.Literal("paused"),
	calls: Schema.Array(HarnessParkedCall),
	pause_usage: Schema.optionalKey(ModelUsage),
	tool_events: Schema.optionalKey(Schema.Array(ToolEvent)),
})

export const HarnessSettledTurn = Schema.Union([
	Schema.Struct({
		ok: Schema.Literal(true),
		reply: HarnessTurnReply,
		tool_events: Schema.optionalKey(Schema.Array(ToolEvent)),
	}),
	Schema.Struct({
		ok: Schema.Literal(false),
		error: Schema.Union([HarnessTurnFailed, TurnInterrupted]),
		tool_events: Schema.optionalKey(Schema.Array(ToolEvent)),
	}),
])
export const HarnessTurnOutcome = Schema.Union([...HarnessSettledTurn.members, HarnessPausedTurn])
export type HarnessTurnOutcome = typeof HarnessTurnOutcome.Type

export const HarnessActionAnswer = Schema.Union([
	Schema.Struct({
		type: Schema.Literal("confirmation"),
		allow: Schema.Boolean,
		deny_message: Schema.String,
	}),
	Schema.Struct({ type: Schema.Literal("result"), text: Schema.String, is_error: Schema.Boolean }),
])

export const HarnessRecoveredTurn = Schema.NullOr(HarnessTurnOutcome)
