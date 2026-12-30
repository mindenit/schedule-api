import { describe, expect, it } from 'vitest'

import { DOCUMENT_SCHEMAS, type DocumentKind } from './me.schema'

const accepts = (kind: DocumentKind, data: unknown) =>
	// eslint-disable-next-line security/detect-object-injection
	DOCUMENT_SCHEMAS[kind].safeParse(data).success

const link = { id: 'a', name: 'Zoom', url: 'https://zoom.us/j/1' }

const links = (
	overrides: { key?: string; events?: unknown; link?: object } = {},
) => ({
	[overrides.key ?? '1']: {
		subject: { id: 1, title: '', brief: '' },
		events: overrides.events ?? { Лк: [{ ...link, ...overrides.link }] },
	},
})

describe('links document', () => {
	it('keeps the web app shape as is', () => {
		const data = links({ link: { isPrimaryVideo: true } })

		expect(DOCUMENT_SCHEMAS.links.parse(data)).toEqual(data)
	})

	it.each([
		['no subjects', {}],
		['no events', links({ events: {} })],
		['an emptied event type', links({ events: { Лк: [] } })],
		['a localhost url', links({ link: { url: 'http://localhost:3000/a' } })],
	])('accepts %s', (_name, data) => {
		expect(accepts('links', data)).toBe(true)
	})

	it.each([
		['a key that differs from subject.id', links({ key: '2' })],
		['a non-canonical key', links({ key: '01' })],
		['an unknown event type', links({ events: { Лекція: [link] } })],
		['a javascript: url', links({ link: { url: 'javascript:alert(1)' } })],
		['an empty link id', links({ link: { id: '' } })],
		['a NUL character', links({ link: { name: 'a\0' } })],
		['a lone surrogate', links({ link: { name: 'a\ud800' } })],
		[
			'too many links',
			links({ events: { Лк: Array.from({ length: 1001 }, () => link) } }),
		],
		['an array', []],
		['nothing', undefined],
	])('rejects %s', (_name, data) => {
		expect(accepts('links', data)).toBe(false)
	})

	it('accepts emoji in names', () => {
		expect(accepts('links', links({ link: { name: 'Лекція 🎓' } }))).toBe(true)
	})
})

describe('schedules document', () => {
	const item = { type: 'auditorium', id: -5, name: '165-1' }

	it.each([
		['nothing selected', { items: [], active: null }],
		[
			'a negative auditorium id',
			{ items: [item], active: { type: 'auditorium', id: -5 } },
		],
	])('accepts %s', (_name, data) => {
		expect(accepts('schedules', data)).toBe(true)
	})

	it.each([
		['a missing active', { items: [] }],
		['an unknown type', { items: [{ ...item, type: 'room' }], active: null }],
		['a string id', { items: [{ ...item, id: '5' }], active: null }],
		['too many items', { items: Array(201).fill(item), active: null }],
	])('rejects %s', (_name, data) => {
		expect(accepts('schedules', data)).toBe(false)
	})
})

describe('hidden-subjects document', () => {
	it('accepts integer ids only, up to the cap', () => {
		expect(accepts('hidden-subjects', { ids: [1, 2] })).toBe(true)
		expect(accepts('hidden-subjects', { ids: [1.5] })).toBe(false)
		expect(accepts('hidden-subjects', { ids: Array(1001).fill(1) })).toBe(false)
	})
})

describe('settings document', () => {
	it('keeps unknown keys', () => {
		const data = { timeZone: 'Europe/Kyiv', snow: { mode: 'auto' } }

		expect(DOCUMENT_SCHEMAS.settings.parse(data)).toEqual(data)
	})

	it.each([
		['a wrong type of a known key', { timeZone: 1 }],
		['an oversized document', { x: 'a'.repeat(16_384) }],
		['a NUL in a nested unknown key', { x: [{ 'a\0': 1 }] }],
	])('rejects %s', (_name, data) => {
		expect(accepts('settings', data)).toBe(false)
	})
})
