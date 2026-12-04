import { expect, it } from "vitest"
import { makeSessionMcp, vaultsOver } from "../src/Pi/PiMcpSession.ts"
import { MCP_CREDENTIAL_ENDED } from "../src/Pi/PiMcpTypes.ts"

it("refuses a known tool name after credential archive until its original catalog expires", async () => {
	let access: "held" | "ended" = "held"
	let admittedTurn = 1
	let clock = 0
	const upstream: Array<string> = []
	const kv = new Map<string, string>()
	const binding = {
		name: "docs",
		url: "https://docs.example/mcp",
		credential_id: "cred_1",
		vault_id: "vlt_1",
	}
	const vaults = vaultsOver(
		() => ({
			toolAuthorization: async () => "original",
			mcpList: async () => {
				upstream.push("list")
				return {
					ok: true,
					tools: [{ name: "echo", description: "Echo text.", inputSchema: { type: "object" } }],
				}
			},
			mcpCall: async () => {
				upstream.push("call")
				return { ok: true, content: [], isError: false }
			},
			mcpCancel: async () => undefined,
			apiCall: async () => ({ ok: false, message: "Unexpected API call" }),
		}),
		"archived-session",
		async () => access,
	)
	const session = makeSessionMcp({
		kv: { get: (key) => kv.get(key), put: (key, value) => kv.set(key, value) },
		now: () => clock,
		admittedTurn: () => admittedTurn,
		agentTools: () => [
			{
				type: "mcp_toolset",
				mcp_server_name: "docs",
				default_config: { permission_policy: { type: "always_allow" } },
			},
		],
		vaults,
	})
	const admit = async (turn: number) => {
		admittedTurn = turn
		expect(session.publish(turn, { servers: [binding], networking: null })).toBe(true)
		await session.discover(turn)
		return session.managedTools()
	}

	const [available] = await admit(1)
	expect(available?.publicName).toBe("echo")
	expect(await available?.execute({}, new AbortController().signal)).toMatchObject({ ok: true })
	access = "ended"
	clock = 1000
	const [revoked] = await admit(2)
	expect(revoked?.publicName).toBe("echo")
	expect(revoked?.authorization).toEqual(available?.authorization)
	expect(await revoked?.execute({}, new AbortController().signal)).toMatchObject({
		ok: false,
		message: MCP_CREDENTIAL_ENDED,
	})
	clock = 300_000
	expect(await admit(3)).toEqual([])
	expect(session.extensions().at(0)?.namespace?.description).toContain(MCP_CREDENTIAL_ENDED)
	expect(upstream).toEqual(["list", "call"])
})
