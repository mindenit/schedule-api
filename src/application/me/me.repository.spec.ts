import { randomUUID } from 'node:crypto'

import { sql, TransactionRollbackError } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

import { MeRepository } from './me.repository'

// Integration test against a migrated Postgres. Opt-in: set TEST_DATABASE_URL.
// Fixtures live in a temp table (it shadows public.* via pg_temp) inside a
// transaction that is always rolled back, or in a scratch schema that is always
// dropped, so existing tables are never modified.
const url = process.env.TEST_DATABASE_URL

const NOW = 1_800_000_000_000

describe.skipIf(!url)('MeRepository (integration)', () => {
	const client = postgres(url ?? '', { max: 1 })
	const db = drizzle(client, { casing: 'snake_case' })

	afterEach(() => {
		vi.restoreAllMocks()
	})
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
				repository
					.saveDocument('a', 'hidden-subjects', version, { ids })
					.then((saved) => saved?.version ?? null)

			vi.spyOn(Date, 'now').mockReturnValue(NOW)

			expect(await save(NOW, [0])).toBeNull()
			expect(await save(0, [1])).toBe(NOW)
			expect(await save(0, [2])).toBeNull()
			expect(await save(NOW, [3])).toBe(NOW + 1)
			expect(await save(NOW, [4])).toBeNull()
			expect(await repository.findDocuments('a')).toEqual([
				{
					kind: 'hidden-subjects',
					id: expect.any(String),
					version: NOW + 1,
					data: { ids: [3] },
				},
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

	it('rejects versions from before an erase once recreated', async () => {
		await withRepository(async (repository) => {
			const write = (version: number) =>
				repository.saveDocument('a', 'links', version, {})
			const save = async (version: number) =>
				(await write(version))?.version ?? null
			const now = vi.spyOn(Date, 'now').mockReturnValue(NOW)

			expect(await save(0)).toBe(NOW)
			expect(await save(NOW)).toBe(NOW + 1)
			await repository.deleteDocuments('a')
			expect(await save(NOW + 1)).toBeNull()

			now.mockReturnValue(NOW + 1000)
			expect(await save(0)).toBe(NOW + 1000)
			expect(await save(NOW)).toBeNull()
			expect(await save(NOW + 1)).toBeNull()
			expect(await save(NOW + 1000)).toBe(NOW + 1001)
		})
	})

	it('gives a recreated document a new id', async () => {
		await withRepository(async (repository) => {
			const created = await repository.saveDocument('a', 'links', 0, {})
			const updated = await repository.saveDocument(
				'a',
				'links',
				created!.version,
				{},
			)
			await repository.deleteDocuments('a')
			const recreated = await repository.saveDocument('a', 'links', 0, {})

			expect(updated?.id).toBe(created?.id)
			expect(recreated?.id).not.toBe(created?.id)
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

			let version = 0
			// First round creates the document, second updates it
			for (let round = 0; round < 2; round++) {
				const results = await Promise.all(
					Array.from({ length: 10 }, (_, i) =>
						repository.saveDocument('a', 'settings', version, { i }),
					),
				)
				const winner = results.findIndex((result) => result !== null)

				const versions = results.filter((result) => result !== null)

				expect(versions).toHaveLength(1)
				version = versions[0].version
				expect(await repository.findDocuments('a')).toEqual([
					{
						kind: 'settings',
						id: versions[0].id,
						version,
						data: { i: winner },
					},
				])
			}
		} finally {
			await parallel.end()
			await client.unsafe(`DROP SCHEMA ${schema} CASCADE`)
		}
	})
})
