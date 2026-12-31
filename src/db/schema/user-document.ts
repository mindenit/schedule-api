import { pgTable, primaryKey, timestamp } from 'drizzle-orm/pg-core'

export const userDocumentTable = pgTable(
	'user_document',
	(t) => ({
		// `sub` of the Mindenit ID access token
		userId: t.text().notNull(),
		kind: t.text().notNull(),
		// New on every create, so a client can tell a recreated document from an edited one
		documentId: t.uuid().notNull().defaultRandom(),
		version: t.bigint({ mode: 'number' }).notNull(),
		data: t.jsonb().notNull(),
		updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
	}),
	(t) => [primaryKey({ columns: [t.userId, t.kind] })],
)
