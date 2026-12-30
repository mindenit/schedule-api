import { randomUUID } from 'node:crypto'

import { sql, TransactionRollbackError } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'

import { MeRepository } from './me.repository'

// Integration test against a migrated Postgres. Opt-in: set TEST_DATABASE_URL.
// Fixtures live in a temp table (it shadows public.* via pg_temp) inside a
// transaction that is always rolled back, or in a scratch schema that is always
// dropped, so existing tables are never modified.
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

	it('starts over after a delete', async () => {
		await withRepository(async (repository) => {
			await repository.saveDocument('a', 'links', 0, {})
			await repository.saveDocument('a', 'links', 1, {})
			await repository.deleteDocuments('a')

			expect(await repository.saveDocument('a', 'links', 2, {})).toBeNull()
			expect(await repository.saveDocument('a', 'links', 0, {})).toBe(1)
		})
	})

	it('lets one of several parallel writers win', async () => {
		// Temp tables are private to a connection, so this one needs a schema.
		const schema = `test_${randomUUID().replaceAll('-', '')}`
		const parallel = postgres(url ?? '', {
			max: 10,
			connection: { search_path: schema },
		})
		await client.unsafe(
			`CREATE SCHEMA ${schema}; CREATE TABLE ${schema}.user_document (LIKE public.user_document INCLUDING ALL)`,
		)

		try {
			const repository = new MeRepository(
				drizzle(parallel, { casing: 'snake_case' }),
			)

			for (const version of [0, 1]) {
				const results = await Promise.all(
					Array.from({ length: 10 }, (_, i) =>
						repository.saveDocument('a', 'settings', version, { i }),
					),
				)
				const winner = results.findIndex((result) => result !== null)

				expect(results.filter((result) => result !== null)).toEqual([
					version + 1,
				])
				expect(await repository.findDocuments('a')).toEqual([
					{ kind: 'settings', version: version + 1, data: { i: winner } },
				])
			}
		} finally {
			await parallel.end()
			await client.unsafe(`DROP SCHEMA ${schema} CASCADE`)
		}
	})
})
