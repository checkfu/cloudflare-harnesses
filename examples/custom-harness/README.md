# Custom harness Worker

The Worker uses OpenAI Chat Completions. It returns tool calls to the host and passes the host's results back to the model.

In a new directory, install the package and copy the starter.

```sh
npm init -y
npm install @checkfu/cloudflare-harnesses effect@4.1.7
cp node_modules/@checkfu/cloudflare-harnesses/examples/custom-harness/{worker.mjs,wrangler.jsonc} .
```

Set a private `HARNESS_TOKEN` and an OpenAI API key, then deploy.

```sh
npx wrangler secret put HARNESS_TOKEN
npx wrangler secret put OPENAI_API_KEY
npx wrangler deploy
```

Use the deployed HTTPS URL and the same bearer token in your host's harness configuration.
