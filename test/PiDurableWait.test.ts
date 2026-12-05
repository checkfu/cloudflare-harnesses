import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import { describe, expect, it, vi } from "vitest"
import { recoverPiDurableTurn, runPiDurableTurn } from "../src/Pi/PiDurableEngine.ts"
import type { PiDurableBackend } from "../src/Pi/PiDurableEngine.ts"
import type { HarnessTurnOutcome, HarnessTurnRequest } from "../src/Harness/TurnContract.ts"
import { createInMemoryPiDurableBackend } from "../src/Testing/PiMemory.ts"
import {
	extractLastUserText,
	makeAssistantReply,
	makeScriptedPiModels,
} from "../src/Testing/PiModels.ts"
import {
	measurePause,
	observePauseWait,
	reportPauseMeasurement,
	waitForPauseProbe,
} from "./helpers/PiPauseProbe.ts"

describe("a Pi turn waiting for a model or workspace", () => {
	const turnRequest = (turn: number, text: string): HarnessTurnRequest => ({
		operationId: `turn:${turn}`,
		unpublishedOperationIds: [],
		turn,
		provider: "openai",
		modelId: "gpt-4o-mini",
		system: null,
		text,
	})

	const blockingBackend = async () => {
		let calls = 0
		let release: () => void = () => undefined
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		let markStarted: () => void = () => undefined
		const started = new Promise<void>((resolve) => {
			markStarted = resolve
		})
		const backend = await createInMemoryPiDurableBackend(
			makeScriptedPiModels(async (model, context, signal) => {
				calls += 1
				markStarted()
				await Promise.race([
					gate,
					new Promise<void>((resolve) => {
						signal?.addEventListener("abort", () => resolve(), { once: true })
					}),
				])
				return signal?.aborted
					? { ...makeAssistantReply(model, null, "", 0, 0), stopReason: "aborted" as const }
					: makeAssistantReply(model, null, `re: ${extractLastUserText(context)}`, 3, 2)
			}),
		)
		return { backend, release, started, calls: () => calls }
	}

	it.each(["fresh", "recovery"] as const)(
		"releases the waiter after inspection fails on a %s wait",
		async (path) => {
			const { backend, release, started, calls } = await blockingBackend()
			const request = turnRequest(1, "held during inspection")
			const observer = await observePauseWait(backend, path, request)
			try {
				const wait = await observer.start()
				await started
				vi.mocked((await backend.pi()).inspect).mockRejectedValueOnce(
					new Error("inspection failed"),
				)
				await expect(wait.result()).rejects.toThrow("inspection failed")
				expect(wait.counts()).toMatchObject({ waitAborts: 1, turnAborts: 0 })
				release()
				expect(
					await Effect.runPromise(recoverPiDurableTurn(backend, request.operationId)),
				).toMatchObject({
					ok: true,
					reply: { text: "re: held during inspection" },
				})
				expect(calls()).toBe(1)
			} finally {
				release()
				observer.restore()
				await backend.close()
			}
		},
	)

	it.each(["fresh", "recovery"] as const)(
		"counts pause polling during a %s wait",
		async (path) => {
			const { backend, release, started } = await blockingBackend()
			const observer = await observePauseWait(
				backend,
				path,
				turnRequest(1, "measure a waiting turn"),
			)
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
			try {
				const wait = await observer.start()
				try {
					await waitForPauseProbe(started, "starting the model")
					let previous = 0
					for (const elapsed of [1000, 10_000, 30_000]) {
						await vi.advanceTimersByTimeAsync(elapsed - previous)
						previous = elapsed
						const counts = wait.counts()
						reportPauseMeasurement({
							path,
							workload: "pending model",
							elapsed,
							atWait: wait.atWait,
							...counts,
						})
						expect(counts).toMatchObject({
							waitCalls: 1,
							submissionReads: elapsed / 100,
							inspections: elapsed / 100,
							waitAborts: 0,
							turnAborts: 0,
						})
					}
					release()
					expect(await wait.result()).toMatchObject({ ok: true })
				} finally {
					release()
					await wait.stop()
				}
			} finally {
				release()
				vi.useRealTimers()
				observer.restore()
				await backend.close()
			}
		},
		15_000,
	)

	it.each(["fresh", "recovery"] as const)(
		"settles or cancels a %s wait before the first tick",
		async (path) => {
			for (const action of ["finish", "cancel"] as const) {
				const { backend, release, started } = await blockingBackend()
				const observer = await observePauseWait(
					backend,
					path,
					turnRequest(1, "measure pause cancellation"),
				)
				vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
				try {
					const wait = await observer.start()
					try {
						await waitForPauseProbe(started, "starting the model")
						await vi.advanceTimersByTimeAsync(99)
						if (action === "cancel") {
							await wait.abort()
						} else {
							release()
						}
						const outcome = await wait.result()
						expect(outcome).toMatchObject(
							action === "cancel"
								? { ok: false, error: { _tag: "TurnInterrupted" } }
								: { ok: true },
						)
						const counts = wait.counts()
						reportPauseMeasurement({
							path,
							workload: action,
							elapsed: 99,
							atWait: wait.atWait,
							...counts,
						})
						expect(counts).toMatchObject({
							inspections: 0,
							turnAborts: action === "cancel" ? 1 : 0,
						})
					} finally {
						release()
						await wait.stop()
					}
				} finally {
					release()
					vi.useRealTimers()
					observer.restore()
					await backend.close()
				}
			}
		},
		15_000,
	)

	it.runIf(measurePause).each(["fresh", "recovery"] as const)(
		"measures real pending polling cost on a %s wait",
		async (path) => {
			for (let repetition = 1; repetition <= 5; repetition++) {
				const { backend, release, started } = await blockingBackend()
				const observer = await observePauseWait(
					backend,
					path,
					turnRequest(1, "measure a pending turn"),
				)
				try {
					const wait = await observer.start()
					try {
						await waitForPauseProbe(started, "starting the model")
						const began = performance.now()
						const startCpu = process.cpuUsage()
						for (const targetMs of [1000, 10_000, 30_000]) {
							const remaining = Math.max(0, Math.ceil(targetMs - (performance.now() - began)))
							await new Promise<void>((resolve) => {
								setTimeout(resolve, remaining)
							})
							const elapsedMs = Number((performance.now() - began).toFixed(3))
							const cpu = process.cpuUsage(startCpu)
							reportPauseMeasurement({
								path,
								workload: "pending model realtime",
								targetMs,
								elapsedMs,
								repetition,
								cpuUserUs: cpu.user,
								cpuSystemUs: cpu.system,
								...wait.counts(),
							})
						}
						release()
						expect(await wait.result()).toMatchObject({ ok: true })
					} finally {
						release()
						await wait.stop()
					}
				} finally {
					release()
					observer.restore()
					await backend.close()
				}
			}
		},
		180_000,
	)

	it("reports a turn cancelled before it reached Pi as interrupted, without calling the model", async () => {
		const { backend, calls } = await blockingBackend()
		try {
			await Effect.runPromise(backend.abort("turn:1"))
			expect(
				await Effect.runPromise(runPiDurableTurn(backend, turnRequest(1, "never sent"))),
			).toMatchObject({
				ok: false,
				error: { _tag: "TurnInterrupted" },
			})
			expect(calls()).toBe(0)
		} finally {
			await backend.close()
		}
	})

	it("reports an aborted running turn as interrupted", async () => {
		const { backend, started } = await blockingBackend()
		try {
			const running = Effect.runPromise(runPiDurableTurn(backend, turnRequest(1, "stop me")))
			await started
			await Effect.runPromise(backend.abort("turn:1"))
			expect(await running).toMatchObject({ ok: false, error: { _tag: "TurnInterrupted" } })
		} finally {
			await backend.close()
		}
	})

	it("makes recovery wait while a turn enters its workspace, then returns that turn's reply", async () => {
		const { backend, release } = await blockingBackend()
		let enter: () => void = () => undefined
		let entering: () => void = () => undefined
		const entered = new Promise<void>((resolve) => {
			entering = resolve
		})
		const slowEntry: PiDurableBackend = {
			...backend,
			enterWorkspace: () =>
				new Promise<boolean>((resolve) => {
					entering()
					enter = () => resolve(true)
				}),
		}
		try {
			const running = Effect.runPromise(runPiDurableTurn(slowEntry, turnRequest(1, "hello")))
			await entered
			let recovered: HarnessTurnOutcome | null | "pending" = "pending"
			const recovering = Effect.runPromise(recoverPiDurableTurn(slowEntry, "turn:1")).then(
				(result) => {
					recovered = result
				},
			)
			await Effect.runPromise(Effect.sleep("20 millis"))
			expect(recovered).toBe("pending")
			enter()
			release()
			expect(await running).toMatchObject({ ok: true, reply: { text: "re: hello" } })
			await recovering
			expect(recovered).toMatchObject({ ok: true, reply: { text: "re: hello" } })
		} finally {
			await backend.close()
		}
	})

	it("ends a turn whose workspace refuses it before asking the model anything", async () => {
		const { backend, release, calls } = await blockingBackend()
		const refusing: PiDurableBackend = { ...backend, enterWorkspace: () => Promise.resolve(false) }
		try {
			expect(
				await Effect.runPromise(runPiDurableTurn(refusing, turnRequest(1, "too late"))),
			).toEqual({ ok: false, error: { _tag: "TurnInterrupted" } })
			expect(calls()).toBe(0)
			release()
			expect(
				await Effect.runPromise(runPiDurableTurn(backend, turnRequest(1, "on time"))),
			).toMatchObject({ ok: true, reply: { text: "re: on time" } })
		} finally {
			await backend.close()
		}
	})

	it("replays a saved reply when a late abort arrives", async () => {
		const { backend, release } = await blockingBackend()
		try {
			release()
			expect(
				await Effect.runPromise(runPiDurableTurn(backend, turnRequest(1, "done first"))),
			).toMatchObject({
				ok: true,
				reply: { text: "re: done first" },
			})
			await Effect.runPromise(backend.abort("turn:1"))
			expect(
				await Effect.runPromise(runPiDurableTurn(backend, turnRequest(1, "done first"))),
			).toMatchObject({
				ok: true,
				reply: { text: "re: done first" },
			})
		} finally {
			await backend.close()
		}
	})

	it("keeps a turn running when the caller's connection drops, and returns its reply on re-entry", async () => {
		const { backend, release, started, calls } = await blockingBackend()
		try {
			await Effect.runPromise(
				Effect.gen(function* () {
					const dropped = yield* Effect.forkChild(
						runPiDurableTurn(backend, turnRequest(1, "keep going")),
						{ startImmediately: true },
					)
					yield* Effect.promise(() => started)
					yield* Fiber.interrupt(dropped)
					expect(Exit.isFailure(yield* Fiber.await(dropped))).toBe(true)
					const next = yield* Effect.forkChild(runPiDurableTurn(backend, turnRequest(2, "next")), {
						startImmediately: true,
					})
					release()
					expect(yield* Fiber.join(next)).toMatchObject({
						ok: true,
						reply: { input_tokens: 3, output_tokens: 2 },
					})
					expect(yield* runPiDurableTurn(backend, turnRequest(1, "keep going"))).toMatchObject({
						ok: true,
						reply: { text: "re: keep going", input_tokens: 3, output_tokens: 2 },
					})
					expect(calls()).toBe(2)
				}),
			)
		} finally {
			await backend.close()
		}
	})

	it("reports an interrupt that lands while the turn is being admitted, without submitting it", async () => {
		const { backend, calls } = await blockingBackend()
		try {
			let admitting: () => void = () => undefined
			const reachedRoot = new Promise<void>((resolve) => {
				admitting = resolve
			})
			let proceed: () => void = () => undefined
			const gate = new Promise<void>((resolve) => {
				proceed = resolve
			})
			const slowRoot: PiDurableBackend = {
				...backend,
				ensureRoot: async (agent) => {
					admitting()
					await gate
					return backend.ensureRoot(agent)
				},
			}
			await Effect.runPromise(
				Effect.gen(function* () {
					const running = yield* Effect.forkChild(
						runPiDurableTurn(slowRoot, turnRequest(1, "cancel me")),
						{ startImmediately: true },
					)
					yield* Effect.promise(() => reachedRoot)
					const aborting = yield* Effect.forkChild(backend.abort("turn:1"), {
						startImmediately: true,
					})
					proceed()
					expect(yield* Fiber.join(running)).toMatchObject({
						ok: false,
						error: { _tag: "TurnInterrupted" },
					})
					yield* Fiber.join(aborting)
					expect(
						yield* Effect.promise(() =>
							backend.storage.submissionByRequest(
								ROOT_CONVERSATION_ID,
								"turn:1",
								BACKGROUND_CONTEXT,
							),
						),
					).toBeUndefined()
					expect(calls()).toBe(0)
				}),
			)
		} finally {
			await backend.close()
		}
	})
})
