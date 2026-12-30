import { describe, expect, it } from 'vitest'

import { EnvSchema, toConfig } from './config.schema'

const clientIds = (value: string) =>
	EnvSchema.shape.CIST_CLIENT_ID.safeParse(value)

describe('CIST_CLIENT_ID', () => {
	it('accepts a single key', () => {
		expect(clientIds('abc').data).toEqual(['abc'])
	})

	it('splits, trims, drops empties and dedupes', () => {
		expect(clientIds(' a , b,,a, ').data).toEqual(['a', 'b'])
	})

	it.each(['', ' , ,'])('rejects %j', (value) => {
		expect(clientIds(value).success).toBe(false)
	})
})

describe('AUTH_*', () => {
	const base = {
		PORT: '8080',
		POSTGRES_USER: 'u',
		POSTGRES_PASSWORD: 'p',
		POSTGRES_HOST: 'h',
		POSTGRES_PORT: '5432',
		POSTGRES_DB: 'd',
		CACHE_USER: 'u',
		CACHE_PASSWORD: 'p',
		CACHE_HOST: 'h',
		CACHE_PORT: '6379',
		CIST_CLIENT_ID: 'c',
		DISCORD_WEBHOOK_URL: 'https://example.com',
		DASH_API_KEY: 'k'.repeat(32),
	}
	const auth = {
		AUTH_ISSUER: 'https://auth.example.com',
		AUTH_AUDIENCE: 'project',
		AUTH_CLIENT_IDS: 'web, android',
	}
	const parse = (env: object) => EnvSchema.safeParse({ ...base, ...env })

	it('reads the group', () => {
		expect(toConfig(EnvSchema.parse({ ...base, ...auth })).auth).toEqual({
			issuer: 'https://auth.example.com',
			audience: 'project',
			clientIds: ['web', 'android'],
		})
	})

	it.each([
		['unset', {}],
		['empty', { AUTH_ISSUER: '', AUTH_AUDIENCE: '', AUTH_CLIENT_IDS: '' }],
	])('is off when %s', (_name, env) => {
		expect(toConfig(EnvSchema.parse({ ...base, ...env })).auth).toBeNull()
	})

	it.each([
		['a trailing slash', { ...auth, AUTH_ISSUER: 'https://a.example/' }],
		['an issuer that is not a url', { ...auth, AUTH_ISSUER: 'auth' }],
		['a non-http issuer', { ...auth, AUTH_ISSUER: 'ftp://a.example' }],
		['no usable client id', { ...auth, AUTH_CLIENT_IDS: ' , ' }],
		['a missing issuer', { ...auth, AUTH_ISSUER: undefined }],
		['an empty audience', { ...auth, AUTH_AUDIENCE: '' }],
		['missing client ids', { ...auth, AUTH_CLIENT_IDS: undefined }],
	])('rejects %s', (_name, env) => {
		expect(parse(env).success).toBe(false)
	})
})
