import type { Api, Model } from "@earendil-works/pi-ai"
import { describe, expect, it } from "@effect/vitest"
import * as Schema from "effect/Schema"
import { HarnessTurnRequest } from "../src/Harness/TurnContract.ts"
import { turnThinkingLevel } from "../src/Pi/PiDurableEngine.ts"
import { createProviderModels } from "../src/Providers/Runtime.ts"

const base = createProviderModels({ env: {} }).getModel("openai", "gpt-4o-mini")!

const reasoning = (thinkingLevelMap?: Model<Api>["thinkingLevelMap"]): Model<Api> => ({
	...base,
	reasoning: true,
	...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
})

const request = {
	operationId: "turn:1",
	turn: 1,
	provider: "openai",
	modelId: "gpt-4o-mini",
	system: null,
	text: "hi",
	unpublishedOperationIds: [],
}

describe("Choosing a turn's reasoning effort", () => {
	it("accepts the five effort levels and nothing else", () => {
		const decode = Schema.decodeUnknownSync(HarnessTurnRequest)
		for (const effort of ["low", "medium", "high", "xhigh", "max"] as const) {
			expect(decode({ ...request, effort }).effort).toBe(effort)
		}
		expect(decode(request)).not.toHaveProperty("effort")
		for (const effort of ["off", "minimal", "HIGH", ""]) {
			expect(() => decode({ ...request, effort })).toThrow()
		}
	})

	it("clears the stored level when a turn names no effort", () => {
		expect(turnThinkingLevel(undefined, reasoning())).toBeNull()
		expect(turnThinkingLevel(undefined, undefined)).toBeNull()
	})

	it("passes a level the model supports through unchanged", () => {
		const model = reasoning({ xhigh: "xhigh", max: "max" })
		for (const effort of ["low", "medium", "high", "xhigh", "max"] as const) {
			expect(turnThinkingLevel(effort, model)).toBe(effort)
		}
	})

	it("clamps a level the model lacks to the nearest one it has", () => {
		expect(turnThinkingLevel("max", reasoning())).toBe("high")
		expect(turnThinkingLevel("xhigh", reasoning({ max: "max" }))).toBe("max")
		expect(turnThinkingLevel("low", reasoning({ low: null }))).toBe("medium")
		expect(turnThinkingLevel("high", { ...base, reasoning: false })).toBe("off")
	})

	it("keeps the requested level when the model is not in the catalog", () => {
		expect(turnThinkingLevel("medium", undefined)).toBe("medium")
	})
})
