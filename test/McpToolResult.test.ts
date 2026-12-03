import { expect, it } from "vitest"
import { prepareMcpToolResult } from "../src/Harness/McpToolResult.ts"

const caption = (text: string) => ({ type: "text" as const, text })
const image = {
	type: "image" as const,
	mimeType: "image/gif",
	data: "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
}
const content = [caption("First caption"), image, caption("Second caption"), image]

it("keeps captions beside inline images while saving exact workspace files", async () => {
	const result = await prepareMcpToolResult(
		{ ok: true, content, isError: false },
		{ turn: 3, taskId: 7 },
		async (files) => {
			expect(
				files.map(({ name, content }) => [name, Buffer.from(content).toString("base64")]),
			).toEqual([
				["2.gif", image.data],
				["4.gif", image.data],
			])
			return true
		},
		true,
	)
	expect(result.content.slice(-4)).toEqual(content)
	expect(result.isError).toBe(false)
})

it("keeps captions when saving the image files is refused", async () => {
	const result = await prepareMcpToolResult(
		{ ok: true, content, isError: false },
		{ turn: 3, taskId: 7 },
		async () => false,
		true,
	)
	expect(result).toEqual({
		content: [
			caption("The tool result files could not be saved in the workspace."),
			caption("First caption"),
			caption("Second caption"),
		],
		isError: true,
		truncated: true,
	})
})
