import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { type ExecutionContext, Logger } from '@nestjs/common'
import {
	type CryptoKey,
	exportJWK,
	generateKeyPair,
	type JWTPayload,
	SignJWT,
} from 'jose'
import type { ConfigService } from 'src/components/config/config.service'
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest'

import { AuthGuard } from './auth.guard'

describe('AuthGuard', () => {
	let server: Server
	let issuer: string
	let privateKey: CryptoKey
	let jwks: string
	let jwksStatus: number
	let guard: AuthGuard

	beforeAll(async () => {
		const pair = await generateKeyPair('RS256')
		privateKey = pair.privateKey
		const jwk = await exportJWK(pair.publicKey)
		jwks = JSON.stringify({
			keys: [{ ...jwk, kid: 'key', alg: 'RS256', use: 'sig' }],
		})

		server = createServer((req, res) => {
			res.statusCode = req.url === '/oauth/v2/keys' ? jwksStatus : 404
			res.end(jwks)
		})
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
		issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
	})

	afterAll(() => {
		server.close()
	})

	const createGuard = (authIssuer: string | null) =>
		new AuthGuard({
			get: () =>
				authIssuer && {
					issuer: authIssuer,
					audience: 'project',
					clientIds: ['web', 'android'],
				},
		} as unknown as ConfigService)

	beforeEach(() => {
		jwksStatus = 200
		guard = createGuard(issuer)
	})

	const now = () => Math.floor(Date.now() / 1000)

	const sign = (claims: JWTPayload = {}, key = privateKey, kid = 'key') =>
		new SignJWT({
			iss: issuer,
			sub: 'user-1',
			aud: ['web', 'project'],
			client_id: 'web',
			jti: 'token-1',
			iat: now(),
			nbf: now(),
			exp: now() + 60,
			...claims,
		})
			.setProtectedHeader({ alg: 'RS256', kid })
			.sign(key)

	const run = async (authorization?: string, target = guard) => {
		const request: { headers: object; userId?: string } = {
			headers: { authorization },
		}
		const header = vi.fn()
		const context = {
			switchToHttp: () => ({
				getRequest: () => request,
				getResponse: () => ({ header }),
			}),
		} as unknown as ExecutionContext

		const outcome = await target.canActivate(context).catch((e: unknown) => e)
		expect(header).toHaveBeenCalledWith('Cache-Control', 'no-store')

		return { outcome, userId: request.userId }
	}

	const invalid = { code: 'AUTH_INVALID_TOKEN', status: 401 }
	const unavailable = { code: 'AUTH_UNAVAILABLE', status: 503 }

	it('accepts an access token and exposes its sub', async () => {
		expect(await run(`Bearer ${await sign()}`)).toEqual({
			outcome: true,
			userId: 'user-1',
		})
	})

	it.each<[string, JWTPayload]>([
		['wrong issuer', { iss: 'https://evil.example' }],
		['wrong audience', { aud: ['web'] }],
		['unknown client_id', { client_id: 'other' }],
		['missing client_id', { client_id: undefined }],
		['expired', { exp: 1 }],
		['missing exp', { exp: undefined }],
		['missing sub', { sub: undefined }],
		['empty sub', { sub: '' }],
		['ID token with a nonce', { nonce: 'n' }],
		['ID token with at_hash', { at_hash: 'h' }],
		['ID token without jti', { jti: undefined }],
	])('rejects %s', async (_name, claims) => {
		const { outcome, userId } = await run(`Bearer ${await sign(claims)}`)

		expect(outcome).toMatchObject(invalid)
		expect(userId).toBeUndefined()
	})

	it.each([undefined, '', 'Bearer', 'Basic abc', 'Bearer not-a-jwt'])(
		'rejects the header %j',
		async (header) => {
			expect((await run(header)).outcome).toMatchObject(invalid)
		},
	)

	it('rejects a token signed by another key', async () => {
		const other = await generateKeyPair('RS256')

		for (const kid of ['key', 'unknown']) {
			const token = await sign({}, other.privateKey, kid)
			expect((await run(`Bearer ${token}`)).outcome).toMatchObject(invalid)
		}
	})

	it('rejects a symmetric token keyed with the public key set', async () => {
		const token = await new SignJWT({ sub: 'user-1' })
			.setProtectedHeader({ alg: 'HS256', kid: 'key' })
			.sign(new TextEncoder().encode(jwks))

		expect((await run(`Bearer ${token}`)).outcome).toMatchObject(invalid)
	})

	it('answers 503 when the key set responds with an error', async () => {
		jwksStatus = 500

		expect((await run(`Bearer ${await sign()}`)).outcome).toMatchObject(
			unavailable,
		)
	})

	it('answers 503 when the key set host is unreachable', async () => {
		const offline = createGuard('http://127.0.0.1:1')

		expect(
			(await run(`Bearer ${await sign()}`, offline)).outcome,
		).toMatchObject(unavailable)
	})

	it('answers 503 when auth is not configured', async () => {
		const unconfigured = createGuard(null)

		for (const header of [undefined, `Bearer ${await sign()}`]) {
			expect((await run(header, unconfigured)).outcome).toMatchObject(
				unavailable,
			)
		}
	})

	it('logs why a token was rejected, without the token or its payload', async () => {
		const warn = vi.spyOn(Logger.prototype, 'warn')
		const reasons = async (header?: string) => {
			warn.mockClear()
			await run(header)
			return warn.mock.calls
		}
		const claimFailed = 'ERR_JWT_CLAIM_VALIDATION_FAILED'

		for (const [claims, reason, claim] of [
			[{ exp: 1 }, 'ERR_JWT_EXPIRED', 'exp'],
			[{ aud: 'secret-aud' }, claimFailed, 'aud'],
			[{ client_id: 'secret-client' }, claimFailed, 'client_id'],
			[{ sub: '' }, claimFailed, 'sub'],
			[{ at_hash: 'secret-hash' }, claimFailed, 'at_hash'],
		] as const) {
			expect(await reasons(`Bearer ${await sign(claims)}`)).toEqual([
				['auth-token-rejected', { reason, claim }],
			])
		}

		expect(await reasons('Bearer not-a-jwt')).toEqual([
			['auth-token-rejected', { reason: 'ERR_JWS_INVALID', claim: undefined }],
		])
		expect(await reasons()).toEqual([
			['auth-token-rejected', { reason: 'missing_token', claim: undefined }],
		])

		warn.mockRestore()
	})
})
