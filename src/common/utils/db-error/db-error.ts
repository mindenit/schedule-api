import postgres from 'postgres'

/*
 * Checks if the error was raised by the database client. postgres.js attaches
 * `query` and `parameters` to every error of a query, connection errors included.
 */
export const isDbError = (error: unknown): error is Error =>
	error instanceof postgres.PostgresError ||
	(error instanceof Error && 'query' in error && 'parameters' in error)

/*
 * Picks the fields of a database error that never hold query parameters.
 * Left out: `detail`, `where`, `stack`, and messages of class 22 (data
 * exception) and client-side errors, which quote the rejected value.
 */
export const describeDbError = (error: Error) => {
	if (!(error instanceof postgres.PostgresError)) {
		return {
			type: 'DatabaseError',
			name: error.name,
			code: 'code' in error ? error.code : undefined,
		}
	}

	return {
		type: 'DatabaseError',
		name: error.name,
		code: error.code,
		message: error.code.startsWith('22') ? undefined : error.message,
		table: error.table_name,
		column: error.column_name,
		constraint: error.constraint_name,
		routine: error.routine,
	}
}
