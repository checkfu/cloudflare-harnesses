import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import cloudflare from "@alchemy.run/cloudflare-runtime/rolldown"
import { harnessWorkerdPlugins } from "@checkfu/harnesses/workerd"
import { rolldown } from "rolldown"

const config = JSON.parse(readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8"))
const bundle = await rolldown({
	input: fileURLToPath(new URL("./src/worker.mjs", import.meta.url)),
	plugins: [
		...harnessWorkerdPlugins,
		cloudflare({
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
		}),
	],
})
try {
	await bundle.write({
		file: fileURLToPath(new URL(config.main, import.meta.url)),
		format: "esm",
		codeSplitting: false,
	})
} finally {
	await bundle.close()
}
