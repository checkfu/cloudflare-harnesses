import { fileURLToPath } from "node:url"

export const harnessContainerImage = () => ({
	context: fileURLToPath(new URL("../", import.meta.url)),
	dockerfile: "container/Dockerfile",
})
