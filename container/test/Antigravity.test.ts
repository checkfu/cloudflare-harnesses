import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { it } from "node:test"
import * as Schema from "effect/Schema"
import { runAntigravityStep } from "../src/Antigravity.ts"
import { antigravityFunctionPrefix } from "../../src/Protocol/Native.ts"

const readChild = Schema.decodeUnknownSync(
	Schema.fromJsonString(Schema.Struct({ port: Schema.Int, pid: Schema.Int })),
)
const descendant = `
	const http = require('node:http');
	process.on('SIGTERM', () => {});
	const socket = http.createServer((_request, response) => response.end('still running'));
	socket.listen(0, '127.0.0.1', () => process.send(socket.address().port));
`

const stopFixture = async (file: string) => {
	try {
		const { pid } = readChild(await readFile(file, "utf8"))
		process.kill(pid, "SIGKILL")
	} catch (error) {
		if (
			!(
				error instanceof Error &&
				"code" in error &&
				(error.code === "ENOENT" || error.code === "ESRCH")
			)
		) {
			throw error
		}
	}
}

for (const stdout of ["ignore", "inherit"] as const) {
	await it(
		`stops a surviving Python SDK descendant with ${stdout} stdout`,
		{ timeout: 30_000 },
		async () => {
			const scratch = await mkdtemp(join(tmpdir(), "checkfu-antigravity-process-test-"))
			const executable = join(scratch, "python-fixture")
			const childInfo = join(scratch, "child.json")
			try {
				await writeFile(
					executable,
					`#!${process.execPath}\n` +
						`
			const { spawn } = require('node:child_process');
			const { writeFileSync } = require('node:fs');
			const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], {
				stdio: ['ignore', '${stdout}', 'ignore', 'ipc']
			});
			child.on('message', (port) => {
				writeFileSync(${JSON.stringify(childInfo)}, JSON.stringify({ port, pid: child.pid }));
				process.stdout.write(JSON.stringify({ text: 'SDK reply' }), () => process.exit(0));
			});
			process.stdin.resume();
		`,
					{ mode: 0o700 },
				)
				const outcome = await runAntigravityStep(
					{
						python: executable,
						model: "fixture",
						modelUrl: new URL("http://127.0.0.1:1"),
						instructions: "",
						input: "Run the fixture.",
						history: [],
						tools: [],
						results: [],
					},
					AbortSignal.timeout(20_000),
				)
				assert.deepEqual(outcome, { type: "reply", text: "SDK reply" })
				const { port } = readChild(await readFile(childInfo, "utf8"))
				await assert.rejects(
					fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(2000) }),
					TypeError,
				)
			} finally {
				try {
					await stopFixture(childInfo)
				} finally {
					await rm(scratch, { recursive: true, force: true })
				}
			}
		},
	)
}

const python = process.env["CHECKFU_ANTIGRAVITY_PYTHON"]
if (python !== undefined) {
	await it("calls an OpenAPI tool whose schema includes type unions", { timeout: 30_000 }, async () => {
		const name = "mcp__orders__lookup"
		const args = { path: { id: "order-42" } }
		let requests = 0
		const provider = createServer((request, response) => {
			request.resume()
			requests += 1
			const tool_calls = [{
				index: 0,
				id: "call_lookup",
				type: "function",
				function: { name: antigravityFunctionPrefix + name, arguments: JSON.stringify(args) },
			}]
			const chunk = (delta: object, finish_reason: string | null) =>
				`data: ${JSON.stringify({
					id: "chatcmpl_fixture",
					object: "chat.completion.chunk",
					model: "fixture",
					created: 0,
					choices: [{ index: 0, delta, finish_reason }],
				})}\n\n`
			response.writeHead(200, { "content-type": "text/event-stream" }).end(
				chunk({ role: "assistant" }, null) +
				chunk({ tool_calls }, null) +
				chunk({}, "tool_calls") +
				"data: [DONE]\n\n",
			)
		})
		provider.listen(0, "127.0.0.1")
		await once(provider, "listening")
		try {
			const address = provider.address()
			assert.ok(address !== null && typeof address !== "string")
			const scalar = { type: ["string", "number", "boolean"] }
			const parameters = {
				type: "object",
				required: ["path"],
				additionalProperties: false,
				properties: {
					path: {
						type: "object",
						required: ["id"],
						additionalProperties: false,
						properties: {
							id: { type: "string", allOf: [{ anyOf: [scalar, { type: "array", items: scalar }] }] },
						},
					},
				},
			}
			const step = await runAntigravityStep({
				python,
				model: "fixture",
				modelUrl: new URL(`http://127.0.0.1:${address.port}/v1`),
				instructions: "Use the toolbox to look up the order.",
				input: "Look up order 42.",
				history: [],
				results: [],
				tools: [{ name, description: "Look up an order.", parameters }],
			}, AbortSignal.timeout(20_000))
			assert.equal(step.type, "tool_call")
			assert.equal(step.name, name)
			assert.deepEqual(step.arguments, args)
			assert.equal(requests, 1)
		} finally {
			await new Promise<void>((resolve, reject) => {
				provider.close((error) => (error === undefined ? resolve() : reject(error)))
				provider.closeAllConnections()
			})
		}
	})
}
