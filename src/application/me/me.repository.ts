import { Inject, Injectable } from '@nestjs/common'
import { and, asc, eq } from 'drizzle-orm'
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { DATABASE_CONNECTION_TOKEN } from 'src/components/database/di-tokens'
import { userDocumentTable } from 'src/db/schema'

import type { DocumentKind } from './me.schema'

@Injectable()
export class MeRepository {
	constructor(
		@Inject(DATABASE_CONNECTION_TOKEN)
		private readonly db: PostgresJsDatabase,
	) {}

	async findDocuments(userId: string) {
		return this.db
			.select({
				kind: userDocumentTable.kind,
				id: userDocumentTable.documentId,
				version: userDocumentTable.version,
				data: userDocumentTable.data,
			})
			.from(userDocumentTable)
			.where(eq(userDocumentTable.userId, userId))
			.orderBy(asc(userDocumentTable.kind))
	}

	/*
	 * Writes a document in one statement, so concurrent writers cannot both win.
	 * @param {number} version - Version the client last saw, 0 to create
	 * @returns Document id and new version, null when `version` is stale
	 */
	async saveDocument(
		userId: string,
		kind: DocumentKind,
		version: number,
		data: unknown,
	): Promise<{ id: string; version: number } | null> {
		// Starting at the current time keeps versions from repeating after an erase.
		const next = version === 0 ? Date.now() : version + 1

		const saved = {
			id: userDocumentTable.documentId,
			version: userDocumentTable.version,
		}

		const rows =
			version === 0
				? await this.db
						.insert(userDocumentTable)
						.values({ userId, kind, version: next, data })
						.onConflictDoNothing()
						.returning(saved)
				: await this.db
						.update(userDocumentTable)
						.set({ version: next, data, updatedAt: new Date() })
						.where(
							and(
								eq(userDocumentTable.userId, userId),
								eq(userDocumentTable.kind, kind),
								eq(userDocumentTable.version, version),
							),
						)
						.returning(saved)

		return rows[0] ?? null
	}

	async deleteDocuments(userId: string): Promise<void> {
		await this.db
			.delete(userDocumentTable)
			.where(eq(userDocumentTable.userId, userId))
	}
}
