import { isRecord } from 'src/common/utils/type-checkers/type-checkers'
import { eventTypeEnum } from 'src/db/schema/event-type-enum'
import { z } from 'zod'

// Constants
const MAX_SUBJECTS = 500
const MAX_LINKS = 1000
const MAX_SCHEDULES = 200
const MAX_HIDDEN_SUBJECTS = 1000
const MAX_DEPTH = 32
// Characters of JSON per document
const MAX_LENGTH = {
	links: 524_288,
	schedules: 131_072,
	'hidden-subjects': 32_768,
	settings: 16_384,
}

const isStorableText = (text: string) =>
	!text.includes('\0') && !/\p{Surrogate}/u.test(text)

// Postgres refuses NUL and lone surrogates anywhere in jsonb, and deep nesting
// overflows the stack of JSON.stringify.
const isStorable = (value: unknown, depth = MAX_DEPTH): boolean => {
	if (typeof value === 'string') return isStorableText(value)
	if (typeof value !== 'object' || value === null) return true

	return (
		depth > 0 &&
		Object.entries(value).every(
			([key, child]) => isStorableText(key) && isStorable(child, depth - 1),
		)
	)
}

// Cheap checks on the raw value, run before `schema` looks at every item.
const documentSchema = <T extends z.ZodType>(schema: T, maxLength: number) =>
	z
		.unknown()
		.refine((val) => isStorable(val), {
			error: `contains characters that cannot be stored or is nested deeper than ${MAX_DEPTH} levels`,
			abort: true,
		})
		.refine((val) => (JSON.stringify(val) ?? '').length <= maxLength, {
			error: `must not exceed ${maxLength} characters of JSON`,
			abort: true,
		})
		.pipe(schema)

const cappedArray = <T extends z.ZodType>(item: T, max: number) =>
	z.unknown().array().max(max).pipe(item.array())

const countLinks = (val: unknown): number =>
	isRecord(val)
		? Object.values(val)
				.flatMap((entry) =>
					isRecord(entry) && isRecord(entry.events)
						? Object.values(entry.events)
						: [],
				)
				.reduce<number>(
					(total, list) => total + (Array.isArray(list) ? list.length : 0),
					0,
				)
		: 0

const LinkSchema = z.looseObject({
	id: z.string().min(1).max(64),
	name: z.string().max(255),
	url: z.url({ protocol: /^https?$/ }).max(2048),
	isPrimaryVideo: z.boolean().optional(),
})

// Zod repeats bad keys in its issues, so client-chosen keys are checked first.
const everyKey = (isValid: (key: string) => boolean) => (val: unknown) =>
	!isRecord(val) || Object.keys(val).every(isValid)

const EVENT_TYPES = new Set<string>(eventTypeEnum.enumValues)

const SubjectLinksSchema = z
	.unknown()
	.refine(
		everyKey((key) => /^-?\d{1,16}$/.test(key)),
		{
			error: 'keys must be subject ids',
			abort: true,
		},
	)
	.refine((val) => !isRecord(val) || Object.keys(val).length <= MAX_SUBJECTS, {
		error: `must not exceed ${MAX_SUBJECTS} subjects`,
		abort: true,
	})
	.refine((val) => countLinks(val) <= MAX_LINKS, {
		error: `must not exceed ${MAX_LINKS} total links`,
		abort: true,
	})
	.pipe(
		z
			.record(
				z.string(),
				z.looseObject({
					subject: z.looseObject({
						id: z.int(),
						title: z.string().max(255),
						brief: z.string().max(255),
					}),
					events: z
						.unknown()
						.refine(
							everyKey((key) => EVENT_TYPES.has(key)),
							{
								error: `event type keys must be one of: ${eventTypeEnum.enumValues.join(', ')}`,
								abort: true,
							},
						)
						.pipe(
							z.partialRecord(
								z.enum(eventTypeEnum.enumValues),
								LinkSchema.array(),
							),
						),
				}),
			)
			.refine(
				(val) =>
					Object.entries(val).every(
						([key, entry]) => String(entry.subject.id) === key,
					),
				'subject.id must match its map key',
			),
	)

const LinksDocumentSchema = z.looseObject({ subjects: SubjectLinksSchema })

// The open schedule is chosen per device, so only the saved list is synced.
const SchedulesDocumentSchema = z.looseObject({
	items: cappedArray(
		z.looseObject({
			type: z.enum(['group', 'teacher', 'auditorium']),
			id: z.int(),
			name: z.string().max(255),
		}),
		MAX_SCHEDULES,
	),
})

const HiddenSubjectsDocumentSchema = z.object({
	ids: cappedArray(z.int(), MAX_HIDDEN_SUBJECTS),
})

const SettingsDocumentSchema = z.looseObject({
	// 'local' (follow the device) or an IANA name. Older spellings differ per client.
	timeZone: z
		.string()
		.max(64)
		.refine((zone) => zone !== 'system' && zone !== 'Europe/Kiev', {
			error: "use 'local' and 'Europe/Kyiv'",
		})
		.optional(),
})

export const DocumentKindSchema = z.enum([
	'links',
	'schedules',
	'hidden-subjects',
	'settings',
])

export type DocumentKind = z.infer<typeof DocumentKindSchema>

export const DOCUMENT_SCHEMAS: Record<DocumentKind, z.ZodType> = {
	links: documentSchema(LinksDocumentSchema, MAX_LENGTH.links),
	schedules: documentSchema(SchedulesDocumentSchema, MAX_LENGTH.schedules),
	'hidden-subjects': documentSchema(
		HiddenSubjectsDocumentSchema,
		MAX_LENGTH['hidden-subjects'],
	),
	settings: documentSchema(SettingsDocumentSchema, MAX_LENGTH.settings),
}

export const DocumentKindParamSchema = z.object({
	kind: DocumentKindSchema,
})

// `data` is checked against DOCUMENT_SCHEMAS once the kind is known.
export const PutDocumentSchema = z.object({
	version: z.int().min(0).describe('Version last seen, 0 to create'),
	data: z.unknown(),
})

export const DocumentSchema = z.object({
	kind: DocumentKindSchema,
	id: z.uuid(),
	version: z.int(),
	// Checked on write; unknown here so the serializer does not strip it.
	data: z.unknown(),
})

export type Document = z.infer<typeof DocumentSchema>
