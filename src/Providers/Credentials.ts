import type { ProviderCredentialId } from "@checkfu/sdk/Schemas"

export interface ProviderCredentials {
	readonly has: (
		id: ProviderCredentialId,
		provider: string,
		signal?: AbortSignal,
	) => Promise<boolean>
	readonly fetch: (
		id: ProviderCredentialId,
		provider: string,
		active: () => boolean,
	) => typeof fetch
}
