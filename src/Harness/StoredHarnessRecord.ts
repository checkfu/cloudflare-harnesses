import type { WorkerObjectState } from "../Protocol/Cloudflare.ts"
import * as Schema from "effect/Schema"

type KeyValue = WorkerObjectState["storage"]["kv"]

export const readHarnessRecord = <A>(schema: Schema.Codec<A, unknown, never, never>) => {
	const isRecord = Schema.is(schema)
	return (kv: Pick<KeyValue, "get">, key: string): A | undefined => {
		const row = kv.get<unknown>(key)
		if (row === undefined || isRecord(row)) {
			return row
		}
		throw new Error(`Invalid durable harness record: ${key}`)
	}
}
