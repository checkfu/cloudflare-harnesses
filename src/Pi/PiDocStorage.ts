import { copyJson } from "@earendil-works/chord/json"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import * as SchemaTransformation from "effect/SchemaTransformation"
import type { CheckfuPiDocSpec } from "./PiDocRegistry.ts"

const validatePiDocRuntimeValue = (
	kind: string,
	version: number,
	validator: (input: unknown) => Effect.Effect<unknown, Schema.SchemaError>,
	rawValue: unknown,
): Effect.Effect<Readonly<Record<string, Schema.Json>>, SchemaIssue.Issue> =>
	Effect.try({
		try: (): Readonly<Record<string, Schema.Json>> => {
			const copied = copyJson(rawValue)
			if (copied === null || typeof copied !== "object" || Array.isArray(copied)) {
				throw new TypeError(`Pi doc "${kind}" v${version} value must be a JSON object`)
			}
			return copied
		},
		catch: (cause) =>
			new SchemaIssue.InvalidValue(
				{
					message: `Pi doc "${kind}" v${version} is not strict JSON: ${
						cause instanceof Error ? cause.message : String(cause)
					}`,
				},
				rawValue,
			),
	}).pipe(Effect.tap((copied) => validator(copied).pipe(Effect.mapError((error) => error.issue))))

export const piDocPersistedSchema = (spec: CheckfuPiDocSpec) => {
	const def = spec.token.definition
	const family = def.family === true
	let conversationSemantics: {
		readonly history: "latest" | "rewindable"
		readonly fork: "asOf" | "current" | "initial"
	} | null = null
	if (def.scope === "conversation") {
		if (def.history === undefined || def.fork === undefined) {
			throw new Error(
				`Conversation-scoped Pi doc "${def.kind}" must declare both history and fork semantics`,
			)
		}
		conversationSemantics = { history: def.history, fork: def.fork }
	}
	const runtimeSchema = Schema.toType(spec.schema)
	const runtimeCodecJson = Schema.toCodecJson(runtimeSchema)
	const validateCurrent = Schema.decodeUnknownEffect(runtimeSchema)
	const value = Schema.Record(Schema.String, Schema.Json).annotate({
		description: JSON.stringify(Schema.toJsonSchemaDocument(runtimeCodecJson)),
	})
	const wireSchema =
		conversationSemantics !== null
			? Schema.Struct({
					version: Schema.Literal(def.version),
					scope: Schema.Literal("conversation" as const),
					history: Schema.Literal(conversationSemantics.history),
					fork: Schema.Literal(conversationSemantics.fork),
					family: Schema.Literal(family),
					value,
				})
			: Schema.Struct({
					version: Schema.Literal(def.version),
					scope: Schema.Literal(def.scope),
					family: Schema.Literal(family),
					value,
				})
	return wireSchema.pipe(
		Schema.decodeTo(
			runtimeCodecJson,
			SchemaTransformation.transformEffect({
				decode: (envelope) =>
					validatePiDocRuntimeValue(def.kind, def.version, validateCurrent, envelope.value),
				encode: (value: Schema.Json) =>
					validatePiDocRuntimeValue(def.kind, def.version, validateCurrent, value).pipe(
						Effect.map((copied) =>
							conversationSemantics !== null
								? {
										version: def.version,
										scope: "conversation" as const,
										history: conversationSemantics.history,
										fork: conversationSemantics.fork,
										family,
										value: copied,
									}
								: {
										version: def.version,
										scope: def.scope,
										family,
										value: copied,
									},
						),
					),
			}),
		),
	)
}
