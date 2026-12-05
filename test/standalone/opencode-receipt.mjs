import { DurableObject } from "cloudflare:workers"
import { SessionId } from "@checkfu/sdk/Schemas"
import { makeAlternateTurns } from "@checkfu/harnesses/internal/Harness/AlternateTurns"
import { makeHarnessUsageReceipts } from "@checkfu/harnesses/internal/Harness/HarnessUsageReceipts"
import { interruptedTurn } from "@checkfu/harnesses/internal/Harness/HarnessTurn"
import { openOpenCode } from "@checkfu/harnesses/internal/Harness/OpenCode"
import { cancelOpenCodeOperation } from "@checkfu/harnesses/internal/Harness/OpenCodeToolPauses"
import { unknownRequest } from "@checkfu/harnesses/internal/Harness/ProviderUsageReceipts"
import { Lifecycle, LifecycleCapability } from "agents/lifecycle"
import { ROOT_SESSION } from "agents/harness/opencode"

const receiptCases = ["cold", "warm", "idle-close", "cold-catalog", "persistent-catalog"]
export const receiptPath = "/opencode-receipt/"
const recoveryJob = "checkfu-opencode-receipt-recovery"
const wakeJob = "opencode-wake:" + ROOT_SESSION

/** @typedef {import("@checkfu/harnesses").HarnessTurnRequest} HarnessTurnRequest */
/** @typedef {import("@checkfu/harnesses/usage").SettleUsageInput} SettleUsageInput */

const receiptKey = "checkfu/opencode/pending-model-receipt"
const session = SessionId.make("sess_contract-opencode-receipt")
/** @type {HarnessTurnRequest} */
const request = {
	harness: "opencode",
	operationId: "turn:1",
	turn: 1,
	provider: "anthropic",
	modelId: "claude-sonnet-5-5",
	system: null,
	text: "Previously interrupted turn.",
	unpublishedOperationIds: [],
}

class PriorOpenCodeJobs extends LifecycleCapability {
	constructor() {
		super("opencode-harness")
	}

	async closeWhenIdle() {
		await this.lifecycle.jobs.push({
			id: "opencode-close",
			fn: "close",
			time: Date.now(),
			singleflight: true,
		})
	}

	async wakeSession() {
		await this.lifecycle.jobs.push({
			id: wakeJob,
			fn: "wake",
			payload: { session: ROOT_SESSION },
			time: Date.now() - 1000,
			singleflight: true,
			recoveryLoop: true,
		})
	}
}

export class OpenCodeReceiptProbe extends DurableObject {
	#storage = this.ctx.storage
	/** @type {Array<{ receipt: SettleUsageInput, fromJob: boolean }>} */
	#settlements = []
	/** @type {Array<string>} */
	#errors = []
	#modelStarts = 0
	#toolDiscoveries = 0
	#catalogBeforeSettlement = false
	#alarms = 0

	#catalogOutage() {
		const mode = this.#storage.kv.get("fixture-case")
		return mode === "cold-catalog" || mode === "persistent-catalog"
	}

	#jobs() {
		return Array.from(this.#storage.sql.exec("SELECT id, running FROM cf_agents_jobs"))
	}

	#receipts = makeHarnessUsageReceipts(this.#storage, {
		begin: async () => {
			this.#modelStarts++
			throw new Error("The receipt alarm attempted another model request.")
		},
		settle: async (receipt) => {
			const fromJob = this.#jobs().some(({ id, running }) => id === recoveryJob && running === 1)
			this.#settlements.push({ receipt, fromJob })
			if (!fromJob) throw new Error("The ledger is unavailable outside its scheduled retry.")
		},
	})

	/** @type {ReturnType<typeof makeAlternateTurns>} */
	#alternate = makeAlternateTurns(
		this.#storage,
		{ isCancelled: () => !this.#catalogOutage(), markCancelled: () => {} },
		async () => {
			throw new Error("A cancelled turn opened the workspace.")
		},
		(first) =>
			openOpenCode({
				ctx: this.ctx,
				first,
				apiKey: "fixture",
				baseUrl: "https://provider.invalid",
				usage: { session, receipts: this.#receipts.openCode },
				tools: {
					list: async () => {
						this.#toolDiscoveries++
						this.#catalogBeforeSettlement ||= this.#storage.kv.get(receiptKey) !== undefined
						if (this.#catalogOutage()) {
							if (
								this.#storage.kv.get("fixture-case") === "cold-catalog" &&
								this.#toolDiscoveries > 1
							) {
								return []
							}
							throw new Error("The tool catalog is unavailable.")
						}
						throw new Error("A cancelled turn discovered tools.")
					},
					call: async () => {
						throw new Error("A cancelled turn dispatched a tool.")
					},
				},
				readRequest: (operation) => this.#alternate.request(operation),
			}),
		{ ready: () => false, events: () => [], answerCall: () => "gone" },
		{
			graceMs: 10_000,
			markNativeCancelled: () => {},
			reset: async () => {},
			keepAlive: (work) => this.ctx.waitUntil(work),
		},
	)

	/** @override @param {Request} incoming */
	async fetch(incoming) {
		if (incoming.method === "POST") {
			const mode = new URL(incoming.url).pathname.slice(receiptPath.length)
			if (!receiptCases.includes(mode)) return new Response(null, { status: 404 })
			return Response.json(await this.#prepare(mode))
		}
		return Response.json({
			alarms: this.#alarms,
			catalogBeforeSettlement: this.#catalogBeforeSettlement,
			nextAlarm: await this.#storage.getAlarm(),
			errors: this.#errors,
			jobs: this.#jobs().map(({ id }) => id),
			modelStarts: this.#modelStarts,
			pending: this.#storage.kv.get(receiptKey) !== undefined,
			settlements: this.#settlements,
			toolDiscoveries: this.#toolDiscoveries,
		})
	}

	/** @param {string} mode */
	async #prepare(mode) {
		const { operationId } = request
		this.#storage.kv.put("fixture-case", mode)
		this.#storage.kv.put("checkfu-session-harness", "opencode")
		this.#storage.kv.put("harness-last-operation", operationId)
		this.#storage.kv.put("harness-operation:" + operationId, request)
		this.#storage.kv.put("harness-outcome:" + operationId, interruptedTurn)
		this.#storage.kv.put("checkfu/opencode/active-operation", operationId)
		if (this.#catalogOutage()) {
			this.#storage.kv.put("checkfu/opencode/segment:" + operationId, {
				status: "running",
				number: 1,
			})
		} else {
			cancelOpenCodeOperation(this.#storage, operationId)
		}
		if (mode === "warm" || mode === "idle-close") await this.#alternate.alarm()

		const receipt = {
			session_id: session,
			request_id: "00000000-0000-4000-8000-000000000001",
			...unknownRequest,
		}
		if (mode !== "idle-close") this.#storage.kv.put(receiptKey, receipt)
		const prior = new PriorOpenCodeJobs()
		new Lifecycle(this).use(prior)
		if (this.#catalogOutage()) await prior.wakeSession()
		await prior.closeWhenIdle()
		return receipt
	}

	/** @override */
	async alarm() {
		this.#alarms++
		try {
			await this.#alternate.alarm()
		} catch (error) {
			// Disable platform retries. The receipt job must arrange its own wake.
			this.#errors.push(String(error))
		}
	}
}
