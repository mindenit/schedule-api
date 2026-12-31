import { describe, expect, it } from 'vitest'

import { DOCUMENT_SCHEMAS, type DocumentKind } from './me.schema'

const accepts = (kind: DocumentKind, data: unknown) =>
	// eslint-disable-next-line security/detect-object-injection
	DOCUMENT_SCHEMAS[kind].safeParse(data).success

const link = { id: 'a', name: 'Zoom', url: 'https://zoom.us/j/1' }

const links = (
	overrides: { key?: string; events?: unknown; link?: object } = {},
) => ({
	subjects: {
		[overrides.key ?? '1']: {
			subject: { id: 1, title: '', brief: '' },
			events: overrides.events ?? { Лк: [{ ...link, ...overrides.link }] },
		},
	},
})

describe('links document', () => {
	it('keeps the web app shape as is', () => {
		const data = links({ link: { isPrimaryVideo: true } })

		expect(DOCUMENT_SCHEMAS.links.parse(data)).toEqual(data)
	})

	it('keeps unknown fields of the entry, subject and link', () => {
		const data = {
			subjects: {
				1: {
					subject: { id: 1, title: '', brief: '', color: 'red' },
					events: { Лк: [{ ...link, pinned: true }] },
					collapsed: { a: [1] },
				},
			},
		}

		expect(DOCUMENT_SCHEMAS.links.parse(data)).toEqual(data)
	})

	it('accepts the most links allowed, with long realistic urls', () => {
		const url = `https://teams.microsoft.com/l/meetup-join/${'a'.repeat(300)}`
		const id = '3f2b8a52-6c1d-4a7e-9f0b-2d5c8e1a7b64'
		const full = { id, name: 'Лекція з математики', url }

		expect(
			accepts('links', links({ events: { Лк: Array(1000).fill(full) } })),
		).toBe(true)
	})

	it('reports too many links once, without checking each of them', () => {
		const data = links({ events: { Лк: Array(1001).fill(0) } })

		expect(DOCUMENT_SCHEMAS.links.safeParse(data).error?.issues).toMatchObject([
			{ message: 'must not exceed 1000 total links' },
		])
	})

	it.each([
		['no subjects', { subjects: {} }],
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
		[
			'too many subjects',
			{
				subjects: Object.fromEntries(
					Array.from({ length: 501 }, (_, id) => [
						id,
						{ subject: { id, title: '', brief: '' }, events: {} },
					]),
				),
			},
		],
		['an oversized unknown field', links({ link: { x: 'a'.repeat(524_288) } })],
		['an array', []],
		['subjects without the wrapper', links().subjects],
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

	it('keeps unknown fields of the root and item', () => {
		const data = { items: [{ ...item, color: 'red' }], order: 'manual' }

		expect(DOCUMENT_SCHEMAS.schedules.parse(data)).toEqual(data)
	})

	it.each([
		['no items', { items: [] }],
		['a negative auditorium id', { items: [item] }],
	])('accepts %s', (_name, data) => {
		expect(accepts('schedules', data)).toBe(true)
	})

	it.each([
		['an oversized unknown field', { items: [], x: 'a'.repeat(131_072) }],
		['an unknown type', { items: [{ ...item, type: 'room' }] }],
		['a string id', { items: [{ ...item, id: '5' }] }],
		['too many items', { items: Array(201).fill(item) }],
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
		['the Android name for the device zone', { timeZone: 'system' }],
		['the old name of Kyiv', { timeZone: 'Europe/Kiev' }],
		['an oversized document', { x: 'a'.repeat(16_384) }],
		[
			'deep nesting',
			JSON.parse('{"x":'.repeat(50_000) + '1' + '}'.repeat(50_000)),
		],
		['a NUL in a nested unknown key', { x: [{ 'a\0': 1 }] }],
	])('rejects %s', (_name, data) => {
		expect(accepts('settings', data)).toBe(false)
	})
})
