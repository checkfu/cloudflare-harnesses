import { DurableObject } from "cloudflare:workers"
import { makePiSession } from "@checkfu/harnesses/pi"
import { staticPiProviderRuntime } from "@checkfu/harnesses/provider-runtime"
import { turnOperationId } from "@checkfu/harnesses/session-protocol"
import { makeModelUsageRecorder } from "@checkfu/harnesses/usage"
import * as Effect from "effect/Effect"

const noTools = () => {
	throw new Error("This starter only runs reply turns.")
}

export class Session extends DurableObject {
	#session = Effect.runPromise(
		makePiSession({
			state: this.ctx,
			providers: staticPiProviderRuntime({ env: this.env }),
			workspace: () => ({
				declarations: async () => [],
				enter: async () => true,
				call: noTools,
				saveToolResultFiles: noTools,
				writeScriptOutput: noTools,
			}),
			codeMode: noTools,
			usage: makeModelUsageRecorder({
				begin: async () => ({ ok: true }),
				settle: async () => ({ ok: true }),
			}),
		}),
	)

	async reply(turn, text) {
		const session = await this.#session
		return Effect.runPromise(
			session.runTurn({
				operationId: turnOperationId(turn),
				turn,
				provider: "anthropic",
				modelId: this.env.MODEL_ID,
				system: null,
				text,
				unpublishedOperationIds: [],
				repliesOnly: true,
			}),
		)
	}

	async alarm(info) {
		await Effect.runPromise((await this.#session).alarm(info))
	}
}

export default {
	async fetch(request, env) {
		if (
			!env.SESSION_TOKEN ||
			request.headers.get("authorization") !== `Bearer ${env.SESSION_TOKEN}`
		) {
			return new Response("Unauthorized.", { status: 401 })
		}
		const route = /^\/sessions\/([\w-]{1,64})\/turns\/([1-9]\d{0,8})$/u.exec(
			new URL(request.url).pathname,
		)
		if (route === null) return new Response("Not found.", { status: 404 })
		if (request.method !== "POST") {
			return new Response("Method not allowed.", { status: 405, headers: { allow: "POST" } })
		}

		let text = ""
		if (request.body !== null) {
			for await (const chunk of request.body.pipeThrough(new TextDecoderStream())) {
				text += chunk
				if (text.length > 16_000) return new Response("Prompt is too long.", { status: 413 })
			}
		}
		if (!text.trim()) return new Response("Enter a prompt.", { status: 400 })

		const [, name, turn] = route
		const outcome = await env.SESSIONS.getByName(name).reply(Number(turn), text)
		return Response.json(outcome)
	},
}
