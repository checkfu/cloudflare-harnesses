import { AgentTools, McpServerName, McpServerUrl } from "@checkfu/sdk/Schemas"
import type { AgentTool, EnvironmentNetworking, OpenApiToolset } from "@checkfu/sdk/Schemas"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

export type { AgentTool, CustomTool } from "@checkfu/sdk/Schemas"

export const MAX_AGENT_TOOLS_TEXT_LENGTH = 200_000
export const AgentToolsText = Schema.String.check(Schema.isMaxLength(MAX_AGENT_TOOLS_TEXT_LENGTH))

export const McpServerBinding = Schema.Struct({
	name: McpServerName,
	url: McpServerUrl,
	credential_id: Schema.NullOr(Schema.String.check(Schema.isMinLength(1))),
	vault_id: Schema.NullOr(Schema.String.check(Schema.isMinLength(1))),
})
export type McpServerBinding = typeof McpServerBinding.Type

const readTools = Schema.decodeOption(Schema.fromJsonString(AgentTools))
export const decodeAgentTools = (text: string): ReadonlyArray<AgentTool> =>
	Option.getOrElse(readTools(text), () => [])

export { MAX_MCP_SERVERS } from "@checkfu/sdk/Schemas"
export type { OpenApiToolset } from "@checkfu/sdk/Schemas"

export const mcpHostAllowed = (
	networking: EnvironmentNetworking | null | undefined,
	host: string,
): boolean =>
	networking === null ||
	networking === undefined ||
	networking.type === "unrestricted" ||
	networking.allow_mcp_servers ||
	networking.allowed_hosts.some((allowed) => allowed.toLowerCase() === host.toLowerCase())

export const openApiToolsets = (tools: ReadonlyArray<AgentTool>): ReadonlyArray<OpenApiToolset> =>
	tools.filter((tool): tool is OpenApiToolset => tool.type === "openapi_toolset")
