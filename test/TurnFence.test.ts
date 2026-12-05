import { DatabaseSync } from "node:sqlite"
import { describe, expect, it } from "@effect/vitest"
import { SqliteTurnFence } from "../src/Pi/TurnFence.ts"
import { sqliteExecutor } from "./fixtures/SqliteExecutor.ts"

describe("SqliteTurnFence", () => {
	it("starts with nothing cancelled", () => {
		const fence = new SqliteTurnFence(sqliteExecutor(new DatabaseSync(":memory:")))
		expect(fence.isCancelled("op-1")).toBe(false)
	})

	it("marks cancellations idempotently and distinguishes ids", () => {
		const fence = new SqliteTurnFence(sqliteExecutor(new DatabaseSync(":memory:")))
		fence.markCancelled("op-1")
		fence.markCancelled("op-1")
		expect(fence.isCancelled("op-1")).toBe(true)
		expect(fence.isCancelled("op-2")).toBe(false)
	})

	it("keeps cancellations across a new instance over the same database", () => {
		const db = new DatabaseSync(":memory:")
		new SqliteTurnFence(sqliteExecutor(db)).markCancelled("op-1")
		const second = new SqliteTurnFence(sqliteExecutor(db))
		expect(second.isCancelled("op-1")).toBe(true)
		expect(second.isCancelled("op-2")).toBe(false)
	})
})
