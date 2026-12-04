import type { Model } from "@earendil-works/pi-ai"
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript"
import { expect, it, vi } from "vitest"
import { orderedResponsesToolContent } from "../../src/Providers/ResponsesToolContent.ts"

const model = {} as Model<"openai-responses">
const image = { type: "image", mimeType: "image/png", data: "iVBORw==" } as const
const context = normalizeContext({
	messages: [
		{
			role: "toolResult",
			toolCallId: "report|fc_report",
			toolName: "read_report",
			content: [
				{ type: "text", text: "First caption." },
				image,
				{ type: "text", text: "Second caption." },
			],
			isError: false,
			timestamp: 0,
		},
	],
})
const wireImage = {
	type: "input_image",
	detail: "auto",
	image_url: "data:image/png;base64,iVBORw==",
}
const grouped = [{ type: "input_text", text: "First caption.\nSecond caption." }, wireImage]
const report = { type: "function_call_output", call_id: "report", output: grouped }
const other = { ...report, call_id: "other" }

it("restores caption order for the same Responses tool call before invoking the payload hook", async () => {
	const next = vi.fn(async () => undefined)
	const hook = orderedResponsesToolContent(context, next)
	const input = { model: "fixture", input: [other, report] }
	const expected = {
		model: "fixture",
		input: [
			other,
			{
				...report,
				output: [
					{ type: "input_text", text: "First caption." },
					wireImage,
					{ type: "input_text", text: "Second caption." },
				],
			},
		],
	}
	expect(await hook?.(input, model)).toEqual(expected)
	expect(next).toHaveBeenCalledExactlyOnceWith(expected, model)
})

it("keeps previously formatted results and accepts the caller's payload replacement", async () => {
	const changed = { ...report, output: [wireImage, { type: "input_text", text: "Other report." }] }
	const supplied = { input: [changed] }
	const next = vi.fn(async (_payload: unknown, _model: Model<"openai-responses">) => null)
	const hook = orderedResponsesToolContent(context, next)
	expect(await hook?.(supplied, model)).toBeNull()
	expect(next).toHaveBeenCalledExactlyOnceWith(supplied, model)
	expect(next.mock.calls[0]?.[0]).toBe(supplied)
})
