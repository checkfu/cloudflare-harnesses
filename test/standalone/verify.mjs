import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import cloudflare from "@alchemy.run/cloudflare-runtime/rolldown"
import { HARNESS_IDS, HarnessTurnRequest, turnOperationId } from "@checkfu/harnesses"
import { HarnessTurnRequest as hostTurnRequest } from "@checkfu/harnesses/session-protocol"
import { harnessStorageManifest } from "@checkfu/harnesses/storage-manifest"
import { ModelPricingSnapshot } from "@checkfu/harnesses/usage"
import { harnessWorkerdPlugins } from "@checkfu/harnesses/workerd"
import * as Schema from "effect/Schema"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { rolldown } from "rolldown"
import { modelResponse } from "./messages.mjs"
import { verifyStarter } from "./verify-starter.mjs"
import { verifyOpenCodeReceipt } from "./verify-opencode-receipt.mjs"

assert.equal(hostTurnRequest, HarnessTurnRequest)
assert.ok(harnessStorageManifest.some(({ id }) => id === "session-table:checkfu_turn_calls"))
assert.deepEqual(HARNESS_IDS, [
	"pi",
	"deepseek",
	"opencode",
	"custom",
	"codex",
	"claude-code",
	"antigravity",
	"grok-build",
])

const compatibilityDate = "2026-11-17"
const compatibilityFlags = ["nodejs_compat"]
const directory = await mkdtemp(join(tmpdir(), "cloudflare-harness-"))
const script = join(directory, "worker.mjs")

const hostWorkspacePrompt = "The host collects deliverables in /customer/exports."
let deepSeekRequests = 0
let custodiedDeepSeekRequests = 0
const startWorker = () =>
	new Miniflare(
		convertV4MiniflareOptions({
			compatibilityDate,
			compatibilityFlags,
			modulesRoot: directory,
			modules: [{ type: "ESModule", path: script }],
			durableObjects: {
				SESSIONS: { className: "Session", useSQLite: true },
				RECEIPTS: { className: "OpenCodeReceiptProbe", useSQLite: true },
			},
			resourcePersistencePath: join(directory, "storage"),
			outboundService: async (request) => {
				const { origin } = new URL(request.url)
				if (origin === "https://provider.invalid") {
					assert.ok(JSON.stringify(await request.clone().json()).includes(hostWorkspacePrompt))
					deepSeekRequests++
					if (request.headers.get("x-key-issuer") === "standalone-host") {
						custodiedDeepSeekRequests++
					}
					return modelResponse(request, "Installed DeepSeek reply.")
				}
				if (origin === "https://api.anthropic.com") {
					assert.ok(JSON.stringify(await request.clone().json()).includes(hostWorkspacePrompt))
					return modelResponse(request, "Installed OpenCode reply.")
				}
				return new Response("Unexpected outbound traffic.", { status: 502 })
			},
		}),
	)
const post = async (mf, path, body) => {
	const response = await mf.dispatchFetch(`http://standalone.test${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	})
	assert.equal(response.status, 200, await response.clone().text())
	return response.json()
}
const turn = {
	operationId: turnOperationId(1),
	turn: 1,
	provider: "custom",
	modelId: "weather",
	system: null,
	text: "Get the weather in Vancouver.",
	unpublishedOperationIds: [],
	tools: JSON.stringify([
		{
			type: "custom",
			name: "current_weather",
			description: "Read the current weather in a city.",
			input_schema: {
				type: "object",
				properties: { city: { type: "string" } },
				required: ["city"],
			},
		},
	]),
}

let worker
try {
	const bundle = await rolldown({
		input: "worker.mjs",
		plugins: [...harnessWorkerdPlugins, cloudflare({ compatibilityDate, compatibilityFlags })],
	})
	try {
		await bundle.write({ file: script, format: "esm", codeSplitting: false })
	} finally {
		await bundle.close()
	}
	worker = startWorker()
	const wrong = await post(worker, "/turn", { ...turn, harness: "pi" })
	assert.equal(wrong.error?.error_type, "harness_mismatch")
	const pending = await post(worker, "/turn", turn)
	assert.equal(pending.ok, "paused", JSON.stringify(pending))
	assert.equal(pending.calls.length, 1)
	assert.equal(pending.calls[0].awaits, "result")
	assert.deepEqual(pending.calls[0].input, { city: "Vancouver" })

	await worker.dispose()
	worker = startWorker()
	const recovered = await post(worker, "/recover", { operationId: turn.operationId })
	assert.deepEqual(recovered, pending)
	const answer = { type: "result", text: "sunny", is_error: false }
	assert.equal(
		await post(worker, "/answer", { id: pending.calls[0].tool_use_id, answer }),
		"delivered",
	)
	const completed = await post(worker, "/turn", turn)
	assert.equal(completed.ok, true, JSON.stringify(completed))
	assert.equal(completed.reply.text, "Weather in Vancouver: sunny")
	assert.deepEqual(await post(worker, "/turn", turn), completed)

	for (const [name, provider, modelId, text] of [
		["pi", "anthropic", "claude-sonnet-4-6", "Installed Pi reply."],
		["deepseek", "deepseek", "deepseek-v4.1-flash", "Installed DeepSeek reply."],
		["deepseek-host", "deepseek", "deepseek-v4.1-flash", "Installed DeepSeek reply."],
		["deepseek-custody", "deepseek", "deepseek-v4.1-flash", "Installed DeepSeek reply."],
		["opencode", "anthropic", "claude-sonnet-4-6", "Installed OpenCode reply."],
	]) {
		const outcome = await post(worker, `/${name}`, {
			operationId: turnOperationId(1),
			turn: 1,
			provider,
			modelId,
			system: null,
			text: "Confirm the installed harness responds.",
			...(name === "deepseek-custody" ? { modelCredentialId: "customer-vault/model-key" } : {}),
			systemContext: hostWorkspacePrompt,
			unpublishedOperationIds: [],
		})
		assert.equal(outcome.ok, true, JSON.stringify(outcome))
		assert.equal(outcome.reply.text, text)
		assert.equal(outcome.reply.input_tokens, 19)
		assert.equal(outcome.reply.output_tokens, 7)
		const receipt = await (
			await worker.dispatchFetch(`http://standalone.test/${name}/receipt`)
		).json()
		assert.equal(receipt.admission.provider, provider)
		assert.deepEqual(
			Schema.decodeUnknownSync(Schema.fromJsonString(ModelPricingSnapshot))(
				receipt.admission.pricing_json,
			),
			JSON.parse(receipt.admission.pricing_json),
		)
		assert.equal(receipt.settlement.request_id, receipt.admission.request_id)
		assert.equal(receipt.settlement.input_tokens, 19)
		assert.equal(receipt.settlement.output_tokens, 7)
	}

	const deepSeekTurn = {
		operationId: turnOperationId(2),
		turn: 2,
		provider: "deepseek",
		modelId: "deepseek-v4.1-flash",
		system: null,
		text: "Continue the installed DeepSeek session.",
		systemContext: hostWorkspacePrompt,
		unpublishedOperationIds: [],
	}
	assert.equal(custodiedDeepSeekRequests, 1)
	assert.deepEqual(await post(worker, "/deepseek-custody/revoke", {}), { ok: true })
	await worker.dispose()
	worker = startWorker()
	const refused = await post(worker, "/deepseek-custody", {
		...deepSeekTurn,
		modelCredentialId: "customer-vault/model-key",
	})
	assert.equal(refused.error?.error_type, "model_credential_unavailable", JSON.stringify(refused))
	assert.equal(custodiedDeepSeekRequests, 1)

	const incompatible = { ...deepSeekTurn, modelId: "deepseek-v4-pro" }
	const requestsBeforeChange = deepSeekRequests
	for (const storage of ["warm", "restarted", "legacy"]) {
		if (storage === "legacy") {
			assert.deepEqual(await post(worker, "/deepseek/restore-legacy-binding", {}), { ok: true })
		}
		if (storage !== "warm") {
			await worker.dispose()
			worker = startWorker()
		}
		const rejected = await post(worker, "/deepseek", incompatible)
		assert.equal(
			rejected.error?.error_type,
			"harness_model_mismatch",
			`${storage}: ${JSON.stringify(rejected)}`,
		)
		assert.equal(deepSeekRequests, requestsBeforeChange)
	}
	const continued = await post(worker, "/deepseek", deepSeekTurn)
	assert.equal(continued.reply?.text, "Installed DeepSeek reply.", JSON.stringify(continued))
	assert.equal(deepSeekRequests, requestsBeforeChange + 1)
	await verifyOpenCodeReceipt(worker)
} finally {
	await worker?.dispose()
	await rm(directory, { recursive: true, force: true })
}
await verifyStarter({
	compatibilityDate,
	directory: await mkdtemp(join(tmpdir(), "cloudflare-harness-starter-")),
})

process.stdout.write(
	"Installed tarball passed the BYOH starter, BYOH restart and replay, and metered Pi, DeepSeek, and OpenCode turns.\n",
)
