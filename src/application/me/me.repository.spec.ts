import { sql, TransactionRollbackError } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'

import { MeRepository } from './me.repository'

// Integration test against a migrated Postgres. Opt-in: set TEST_DATABASE_URL.
// Fixtures live in a temp table (it shadows public.* via pg_temp) inside a
// transaction that is always rolled back, so the target DB is never modified.
const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('MeRepository (integration)', () => {
	const client = postgres(url ?? '', { max: 1 })
	const db = drizzle(client, { casing: 'snake_case' })

	afterAll(() => client.end())

	const withRepository = async (
		fn: (repository: MeRepository) => Promise<void>,
	) => {
		await db
			.transaction(async (tx) => {
				await tx.execute(
					sql.raw(
						'CREATE TEMP TABLE user_document (LIKE public.user_document INCLUDING ALL) ON COMMIT DROP',
					),
				)
				await fn(new MeRepository(tx))
				tx.rollback()
			})
			.catch((e: unknown) => {
				if (!(e instanceof TransactionRollbackError)) throw e
			})
	}

	it('writes only on top of the version last seen', async () => {
		await withRepository(async (repository) => {
			const save = (version: number, ids: number[]) =>
				repository.saveDocument('a', 'hidden-subjects', version, { ids })

			expect(await save(1, [0])).toBeNull()
			expect(await save(0, [1])).toBe(1)
			expect(await save(0, [2])).toBeNull()
			expect(await save(1, [3])).toBe(2)
			expect(await save(1, [4])).toBeNull()
			expect(await repository.findDocuments('a')).toEqual([
				{ kind: 'hidden-subjects', version: 2, data: { ids: [3] } },
			])
		})
	})

	it('keeps users apart', async () => {
		await withRepository(async (repository) => {
			await repository.saveDocument('a', 'links', 0, {})
			await repository.saveDocument('b', 'links', 0, {})
			await repository.deleteDocuments('a')

			expect(await repository.findDocuments('a')).toEqual([])
			expect(await repository.findDocuments('b')).toHaveLength(1)
		})
	})
})
