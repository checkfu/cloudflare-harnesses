import { describe, expect, it } from "@effect/vitest"
import { scriptOutputEnv } from "../src/Pi/Codemode.ts"
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context"

const SCRIPT_OUTPUT = { cwd: "/runner", directory: "/runner/exports" }

describe("Where scripts save their output", () => {
	it("writes text and bytes into its own directory of the workspace and refuses everything else", async () => {
		const written: Array<readonly [string, string | Uint8Array]> = []
		const env = scriptOutputEnv(SCRIPT_OUTPUT, (path, content) => {
			written.push([path, content])
			return Promise.resolve(undefined)
		})
		const dir = await env.createTempDir("pi-codemode-", BACKGROUND_CONTEXT)
		expect(dir.ok && dir.value.startsWith("/runner/exports/pi-codemode-")).toBe(true)
		const path = `${dir.ok ? dir.value : ""}/output.txt`

		expect(await env.writeFile(path, "full text", BACKGROUND_CONTEXT)).toEqual({
			ok: true,
			value: undefined,
		})
		expect(
			(await env.writeFile(`${path}.png`, new Uint8Array([1, 2]), BACKGROUND_CONTEXT)).ok,
		).toBe(true)
		expect(written).toEqual([
			[path, "full text"],
			[`${path}.png`, new Uint8Array([1, 2])],
		])
		expect((await env.readTextFile(path, BACKGROUND_CONTEXT)).ok).toBe(false)
		expect((await env.exec("ls", undefined, BACKGROUND_CONTEXT)).ok).toBe(false)
	})

	it("refuses a cancelled invocation before dispatch and keeps a sibling live", async () => {
		const cancelled = new AbortController()
		cancelled.abort()
		const seen: Array<AbortSignal | undefined> = []
		const scoped = scriptOutputEnv(SCRIPT_OUTPUT, (_path, _content, signal) => {
			seen.push(signal)
			return Promise.resolve(undefined)
		})
		const path = "/runner/exports/run/output.txt"
		const stopped = await scoped.writeFile(
			path,
			"discard",
			withAbortSignal(cancelled.signal, BACKGROUND_CONTEXT),
		)
		expect(stopped.ok ? "" : stopped.error.message).toBe("The script invocation has ended.")
		expect(seen).toEqual([])
		const sibling = new AbortController()
		expect(
			(
				await scoped.writeFile(
					path,
					new Uint8Array([128]),
					withAbortSignal(sibling.signal, BACKGROUND_CONTEXT),
				)
			).ok,
		).toBe(true)
		expect(seen).toHaveLength(1)
		expect(seen[0]?.aborted).toBe(false)
	})

	it("names each run's directory with a whole UUID", async () => {
		const env = scriptOutputEnv(SCRIPT_OUTPUT, () => Promise.resolve(undefined))
		const dir = await env.createTempDir("pi-codemode-", BACKGROUND_CONTEXT)
		expect(dir.ok ? dir.value : "").toMatch(
			/^\/runner\/exports\/pi-codemode-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
		)
	})

	it("passes the workspace's refusal on", async () => {
		const env = scriptOutputEnv(SCRIPT_OUTPUT, () => Promise.resolve("disk full"))
		const result = await env.writeFile("/runner/exports/x/output.txt", "text", BACKGROUND_CONTEXT)
		expect(result.ok).toBe(false)
		expect(result.ok ? "" : result.error.message).toBe("disk full")
	})

	it("turns a write that throws into a refusal", async () => {
		const env = scriptOutputEnv(SCRIPT_OUTPUT, () =>
			Promise.reject(new Error("/runner/exports is not a directory")),
		)
		const result = await env.writeFile("/runner/exports/y/image-1.png", "x", BACKGROUND_CONTEXT)
		expect(result.ok ? "" : result.error.message).toBe("/runner/exports is not a directory")
	})
})
