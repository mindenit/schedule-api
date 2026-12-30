import { pgTable, primaryKey, timestamp } from 'drizzle-orm/pg-core'

export const userDocumentTable = pgTable(
	'user_document',
	(t) => ({
		// `sub` of the Mindenit ID access token
		userId: t.text().notNull(),
		kind: t.text().notNull(),
		version: t.bigint({ mode: 'number' }).notNull(),
		data: t.jsonb().notNull(),
		updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
	}),
	(t) => [primaryKey({ columns: [t.userId, t.kind] })],
)
