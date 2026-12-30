import { eventTypeEnum } from 'src/db/schema/event-type-enum'
import { z } from 'zod'

// Constants
const MAX_SUBJECTS = 500
const MAX_LINKS = 1000
const MAX_SCHEDULES = 200
const MAX_HIDDEN_SUBJECTS = 1000
const MAX_SETTINGS_LENGTH = 16_384

const isStorableText = (text: string) =>
	!text.includes('\0') && !/\p{Surrogate}/u.test(text)

// Postgres refuses NUL and lone surrogates anywhere in jsonb.
const isStorable = (data: unknown): boolean => {
	let storable = true

	JSON.stringify(data, (key, value: unknown) => {
		storable &&=
			isStorableText(key) &&
			(typeof value !== 'string' || isStorableText(value))
		return value
	})

	return storable
}

const storable = <T extends z.ZodType>(schema: T) =>
	schema.refine(isStorable, 'text contains characters that cannot be stored')

const LinkSchema = z.object({
	id: z.string().min(1).max(64),
	name: z.string().max(255),
	url: z.url({ protocol: /^https?$/ }).max(2048),
	isPrimaryVideo: z.boolean().optional(),
})

const LinksDocumentSchema = z
	.record(
		z.string(),
		z.object({
			subject: z.object({
				id: z.int(),
				title: z.string().max(255),
				brief: z.string().max(255),
			}),
			events: z.partialRecord(
				z.enum(eventTypeEnum.enumValues),
				LinkSchema.array(),
			),
		}),
	)
	.refine(
		(val) =>
			Object.entries(val).every(
				([key, entry]) => String(entry.subject.id) === key,
			),
		'subject.id must match its map key',
	)
	.refine(
		(val) => Object.keys(val).length <= MAX_SUBJECTS,
		`must not exceed ${MAX_SUBJECTS} subjects`,
	)
	.refine(
		(val) =>
			Object.values(val).flatMap((entry) => Object.values(entry.events).flat())
				.length <= MAX_LINKS,
		`must not exceed ${MAX_LINKS} total links`,
	)

const ScheduleRefSchema = z.object({
	type: z.enum(['group', 'teacher', 'auditorium']),
	id: z.int(),
})

const SchedulesDocumentSchema = z.object({
	items: ScheduleRefSchema.extend({ name: z.string().max(255) })
		.array()
		.max(MAX_SCHEDULES),
	active: ScheduleRefSchema.nullable(),
})

const HiddenSubjectsDocumentSchema = z.object({
	ids: z.int().array().max(MAX_HIDDEN_SUBJECTS),
})

const SettingsDocumentSchema = z
	.looseObject({
		timeZone: z.string().max(64).optional(),
		defaultView: z.string().max(64).optional(),
	})
	.refine(
		(val) => JSON.stringify(val).length <= MAX_SETTINGS_LENGTH,
		`must not exceed ${MAX_SETTINGS_LENGTH} characters of JSON`,
	)

export const DocumentKindSchema = z.enum([
	'links',
	'schedules',
	'hidden-subjects',
	'settings',
])

export type DocumentKind = z.infer<typeof DocumentKindSchema>

export const DOCUMENT_SCHEMAS: Record<DocumentKind, z.ZodType> = {
	links: storable(LinksDocumentSchema),
	schedules: storable(SchedulesDocumentSchema),
	'hidden-subjects': HiddenSubjectsDocumentSchema,
	settings: storable(SettingsDocumentSchema),
}

export const DocumentKindParamSchema = z.object({
	kind: DocumentKindSchema,
})

// `data` is checked against DOCUMENT_SCHEMAS once the kind is known.
export const PutDocumentSchema = z.object({
	version: z
		.int()
		.min(0)
		// Postgres integer max, less the increment
		.max(2_147_483_646)
		.describe('Version the client last saw, 0 to create'),
	data: z.unknown(),
})

export const DocumentSchema = z.object({
	kind: DocumentKindSchema,
	version: z.int(),
	// Checked on write; unknown here so the serializer does not strip it.
	data: z.unknown(),
})

export type Document = z.infer<typeof DocumentSchema>
