import fastifyRateLimit from '@fastify/rate-limit'
import { Reflector } from '@nestjs/core'
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod'
import { GlobalExceptionFilter } from 'src/common/filters/global-exception.filter'
import { AuthGuard } from 'src/common/guards/auth.guard'
import { ErrorsInterceptor } from 'src/common/interceptors/error.interceptor'
import { TransformInterceptor } from 'src/common/interceptors/transform.interceptor'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { MeController } from './me.controller'
import { MeRepository } from './me.repository'

// Runs the controller behind the same pipe, filter and interceptors as main.ts.
describe('MeController', () => {
	const ID = '3f2b8a52-6c1d-4a7e-9f0b-2d5c8e1a7b64'
	let app: NestFastifyApplication
	let userId = 'user-1'
	const repository = {
		findDocuments: vi.fn(),
		saveDocument: vi.fn(),
		deleteDocuments: vi.fn(),
	}

	beforeAll(async () => {
		const module = await Test.createTestingModule({
			controllers: [MeController],
			providers: [{ provide: MeRepository, useValue: repository }],
		})
			.overrideGuard(AuthGuard)
			.useValue({
				canActivate: (context: {
					switchToHttp: () => { getRequest: () => { userId: string } }
				}) => {
					context.switchToHttp().getRequest().userId = userId
					return true
				},
			})
			.compile()

		app = module.createNestApplication<NestFastifyApplication>(
			new FastifyAdapter(),
			{ logger: false },
		)
		// eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument
		await app.register(fastifyRateLimit as any, { global: false })
		app.useGlobalFilters(new GlobalExceptionFilter())
		app.useGlobalInterceptors(
			new ZodSerializerInterceptor(app.get(Reflector)),
			new ErrorsInterceptor(),
			new TransformInterceptor(),
		)
		app.useGlobalPipes(new ZodValidationPipe())
		await app.init()
	})

	afterAll(() => app.close())

	const put = (kind: string, payload: object) =>
		app.inject({ method: 'PUT', url: `/me/documents/${kind}`, payload })

	it('returns the signed-in user', async () => {
		const res = await app.inject('/me')

		expect(res.statusCode).toBe(200)
		expect(res.json()).toEqual({
			success: true,
			data: { id: 'user-1' },
			error: null,
		})
	})

	it('erases the documents of the signed-in user', async () => {
		repository.deleteDocuments.mockResolvedValue(undefined)

		const res = await app.inject({ method: 'DELETE', url: '/me/documents' })

		expect(res.statusCode).toBe(200)
		expect(res.json()).toEqual({ success: true, data: null, error: null })
		expect(repository.deleteDocuments).toHaveBeenCalledExactlyOnceWith('user-1')
	})

	it('returns documents without stripping their data', async () => {
		const documents = [
			{
				kind: 'settings',
				id: ID,
				version: 3,
				data: { snow: { mode: 'auto' } },
			},
		]
		repository.findDocuments.mockResolvedValue(documents)

		const res = await app.inject('/me/documents')

		expect(res.json()).toEqual({ success: true, data: documents, error: null })
		expect(repository.findDocuments).toHaveBeenCalledWith('user-1')
	})

	it('returns the new version', async () => {
		repository.saveDocument.mockResolvedValue({ id: ID, version: 3 })

		const res = await put('hidden-subjects', { version: 2, data: { ids: [1] } })

		expect(res.statusCode).toBe(200)
		expect(res.json()).toMatchObject({ data: { id: ID, version: 3 } })
		expect(repository.saveDocument).toHaveBeenCalledWith(
			'user-1',
			'hidden-subjects',
			2,
			{ ids: [1] },
		)
	})

	it('answers 409 to a stale version', async () => {
		repository.saveDocument.mockResolvedValue(null)

		const res = await put('links', { version: 1, data: { subjects: {} } })

		expect(res.statusCode).toBe(409)
		expect(res.json()).toMatchObject({
			success: false,
			error: { code: 'DOCUMENT_VERSION_CONFLICT' },
		})
	})

	it.each<[string, string, object]>([
		['an unknown kind', 'other', { version: 0, data: {} }],
		['a missing version', 'links', { data: {} }],
		['an unsafe integer version', 'links', { version: 2 ** 53, data: {} }],
		['missing data', 'links', { version: 0 }],
		['data of another kind', 'schedules', { version: 0, data: { ids: [] } }],
	])('answers 400 to %s', async (_name, kind, payload) => {
		repository.saveDocument.mockClear()

		expect((await put(kind, payload)).statusCode).toBe(400)
		expect(repository.saveDocument).not.toHaveBeenCalled()
	})

	it('caps the number of validation issues returned', async () => {
		const ids = Array(1000).fill('x')

		const res = await put('hidden-subjects', { version: 0, data: { ids } })

		expect(res.statusCode).toBe(400)
		const { error } = res.json<{ error: { details: { errors: unknown[] } } }>()
		expect(error.details.errors).toHaveLength(20)
	})

	it.each([
		['subject', { ['k'.repeat(10_000)]: {} }],
		[
			'event type',
			{
				1: {
					subject: { id: 1, title: '', brief: '' },
					events: { ['k'.repeat(10_000)]: [] },
				},
			},
		],
	])('does not echo a bad %s key', async (_name, data) => {
		const res = await put('links', { version: 0, data: { subjects: data } })

		expect(res.statusCode).toBe(400)
		expect(res.body).not.toContain('kkk')
	})

	it('limits writes per user, not per IP', async () => {
		repository.saveDocument.mockResolvedValue({ id: ID, version: 1 })
		const write = () => put('links', { version: 0, data: { subjects: {} } })

		userId = 'busy'
		for (let i = 0; i < 60; i++) {
			expect((await write()).statusCode).toBe(200)
		}
		const limited = await write()

		expect(limited.statusCode).toBe(429)
		expect(limited.headers['retry-after']).toMatch(/^\d+$/)
		expect(limited.json()).toMatchObject({
			error: { code: 'USER_RATE_LIMIT_EXCEEDED' },
		})
		expect((await app.inject('/me/documents')).statusCode).toBe(200)

		userId = 'other'
		expect((await write()).statusCode).toBe(200)
		userId = 'user-1'
	})
})
