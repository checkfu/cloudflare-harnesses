/**
 * @param {Request} request
 * @param {string} text
 */
export const modelResponse = async (request, text) => {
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
		{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
		{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
		{ type: "content_block_stop", index: 0 },
		{
			type: "message_delta",
			delta: { stop_reason: "end_turn", stop_sequence: null },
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
