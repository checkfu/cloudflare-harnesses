import {
	beginModelUsageInput,
	settleModelUsageInput,
	ModelSpendStopReason,
} from "../Protocol/UsageRpc.ts"
import * as Schema from "effect/Schema"

const Accepted = Schema.Struct({ ok: Schema.Literal(true) })
const Receipt = Schema.Union([Accepted, Schema.Struct({ ok: Schema.Literal(false) })])

export const ModelUsageCalls = {
	beginModelUsage: {
		args: Schema.Tuple([Schema.Struct(beginModelUsageInput)]),
		result: Schema.Union([
			Accepted,
			Schema.Struct({
				ok: Schema.Literal(false),
				stop_reason: Schema.optionalKey(ModelSpendStopReason),
			}),
		]),
	},
	settleModelUsage: { args: Schema.Tuple([Schema.Struct(settleModelUsageInput)]), result: Receipt },
}

export class ModelSpendRefused extends Schema.TaggedError<
	ModelSpendRefused,
	{ readonly brand: unique symbol }
>()("ModelSpendRefused", { reason: ModelSpendStopReason }) {}

export const isModelSpendRefused = Schema.is(ModelSpendRefused)

export type BeginUsageInput = (typeof ModelUsageCalls.beginModelUsage.args.Type)[0]
export type SettleUsageInput = (typeof ModelUsageCalls.settleModelUsage.args.Type)[0]

export interface ModelUsageRecorder {
	readonly begin: (input: BeginUsageInput) => Promise<void>
	readonly settle: (input: SettleUsageInput) => Promise<void>
}
