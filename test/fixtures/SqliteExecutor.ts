import type { DatabaseSync, SQLInputValue } from "node:sqlite"
import type { SqlExecutor } from "../../src/Pi/TurnFence.ts"

export const sqliteExecutor = (db: DatabaseSync): SqlExecutor => ({
	exec: (query, ...bindings) => {
		const statement = db.prepare(query)
		const values = bindings as ReadonlyArray<SQLInputValue>
		if (statement.columns().length > 0) {
			return statement.all(...values)
		}
		statement.run(...values)
		return []
	},
})
