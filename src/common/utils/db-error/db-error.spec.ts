import type { CallHandler, ExecutionContext } from '@nestjs/common'
import { HttpException, Logger } from '@nestjs/common'
import postgres from 'postgres'
import { firstValueFrom, throwError } from 'rxjs'
import { ErrorsInterceptor } from 'src/common/interceptors/error.interceptor'
import { createDrizzleLogger } from 'src/components/logger/helpers/drizzle.helper'
import { LoggerService } from 'src/components/logger/logger.service'
import { afterEach, describe, expect, it, vi } from 'vitest'

const SECRET = 'https://zoom.us/j/1?pwd=secret'

const PostgresError = postgres.PostgresError as unknown as new (
	fields: object,
) => Error

const invalidInput = new PostgresError({
	code: '22P02',
	message: `invalid input syntax for type json: "${SECRET}"`,
	detail: `Token "${SECRET}" is invalid.`,
	where: `JSON data, line 1: ${SECRET}`,
	routine: 'json_errsave_error',
})
const duplicate = new PostgresError({
	code: '23505',
	message: 'duplicate key value violates unique constraint "pk"',
	detail: `Key (user_id)=(${SECRET}) already exists.`,
	constraint_name: 'pk',
})
// What postgres.js does to errors that did not come from the server
const connection = Object.defineProperties(
	Object.assign(new Error(`write CONNECT_TIMEOUT ${SECRET}`), {
		code: 'CONNECT_TIMEOUT',
	}),
	{ query: { value: 'select $1' }, parameters: { value: [SECRET] } },
)

afterEach(() => {
	vi.restoreAllMocks()
})

const captureLogs = () => {
	const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
	vi.spyOn(process.stderr, 'write').mockImplementation(write)
	return () => write.mock.calls.map(([chunk]) => String(chunk)).join('')
}

describe('LoggerService', () => {
	it.each([
		['22P02', invalidInput],
		['23505', duplicate],
		['CONNECT_TIMEOUT', connection],
	])('logs %s without query parameters', (code, error) => {
		const logs = captureLogs()

		new LoggerService().error('failed', {
			error,
			nested: new Error('outer', { cause: error }),
		})

		expect(logs()).toContain(code)
		expect(logs()).not.toContain(SECRET)
	})

	it('keeps the message and stack of other errors', () => {
		const logs = captureLogs()

		new LoggerService().error('failed', { error: new Error('boom') })

		expect(logs()).toContain('"message": "boom"')
		expect(logs()).toContain('"stack"')
	})

	it('hides query params of user documents only', () => {
		const logs = captureLogs()
		const drizzleLogger = createDrizzleLogger(new LoggerService())

		drizzleLogger.logQuery('insert into "user_document" values ($1)', [SECRET])
		expect(logs()).toContain('[redacted]')
		expect(logs()).not.toContain(SECRET)

		drizzleLogger.logQuery('select $1 from "subject"', ['public'])
		expect(logs()).toContain('public')
	})
})

describe('ErrorsInterceptor', () => {
	const intercept = async (error: Error) => {
		const log = vi.spyOn(Logger.prototype, 'error').mockReturnValue(undefined)
		const context = {
			switchToHttp: () => ({ getRequest: () => ({}), getResponse: () => ({}) }),
		} as unknown as ExecutionContext
		const next: CallHandler = { handle: () => throwError(() => error) }

		const thrown = await firstValueFrom(
			new ErrorsInterceptor().intercept(context, next),
		).catch((e: unknown) => e as HttpException)

		return {
			response: (thrown as HttpException).getResponse(),
			logged: JSON.stringify(log.mock.calls),
		}
	}

	it.each([
		['22P02', invalidInput],
		['23505', duplicate],
		['CONNECT_TIMEOUT', connection],
	])('hides a %s database error from the client', async (code, error) => {
		const { response, logged } = await intercept(error)

		expect(response).toEqual({
			message: 'Internal server error',
			error: 'InternalServerError',
			statusCode: 500,
		})
		expect(logged).toContain(code)
		expect(logged).not.toContain(SECRET)
	})

	it('leaves other errors unchanged', async () => {
		expect((await intercept(new Error('boom'))).response).toMatchObject({
			details: { originalMessage: 'boom', originalName: 'Error' },
		})
	})
})
