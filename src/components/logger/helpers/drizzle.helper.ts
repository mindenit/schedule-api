import type { Logger as DrizzleLogger } from 'drizzle-orm'

import { LoggerService } from '../logger.service'

export const createDrizzleLogger = (logger: LoggerService): DrizzleLogger => ({
	logQuery(query, params) {
		// User documents are personal data, keep their contents out of the logs.
		const isPersonal = query.includes('"user_document"')
		logger.log('db.query', {
			query,
			params: isPersonal ? '[redacted]' : params,
		})
	},
})
