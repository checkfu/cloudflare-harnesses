/**
 * @param {Request} request
 * @param {string | ((payload: unknown) => string | { id: string, name: string, input: object })} answer
 */
export const modelResponse = async (request, answer) => {
	if (new URL(request.url).pathname !== "/v1/messages" || request.method !== "POST") {
		return new Response(null, { status: 401 })
	}
	const payload = await request.json()
	if (
		typeof payload !== "object" ||
		payload === null ||
		!("model" in payload) ||
		typeof payload.model !== "string"
	) {
		return new Response("Missing model.", { status: 400 })
	}
	const result = typeof answer === "string" ? answer : answer(payload)
	const text = typeof result === "string"
	const content_block = text
		? { type: "text", text: "" }
		: { type: "tool_use", id: result.id, name: result.name, input: {} }
	const delta = text
		? { type: "text_delta", text: result }
		: { type: "input_json_delta", partial_json: JSON.stringify(result.input) }
	const frames = [
		{
			type: "message_start",
			message: {
				id: "msg_standalone",
				type: "message",
				role: "assistant",
				model: payload.model,
				content: [],
				stop_reason: null,
				stop_sequence: null,
				usage: { input_tokens: 19, output_tokens: 0 },
			},
		},
		{ type: "content_block_start", index: 0, content_block },
		{ type: "content_block_delta", index: 0, delta },
		{ type: "content_block_stop", index: 0 },
		{
			type: "message_delta",
			delta: { stop_reason: text ? "end_turn" : "tool_use", stop_sequence: null },
			usage: { output_tokens: 7 },
		},
		{ type: "message_stop" },
	]
	return new Response(
		frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join(""),
		{
			headers: { "content-type": "text/event-stream" },
		},
	)
}

export const piPausePrompt = "Read the host note and wait for the weather."
