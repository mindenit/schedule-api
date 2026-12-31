import { createZodDto } from 'nestjs-zod'
import { getSuccessResponseSchema } from 'src/common/schemas/response.schema'
import { z } from 'zod'

import {
	DocumentKindParamSchema,
	DocumentSchema,
	PutDocumentSchema,
} from '../me.schema'

export class DocumentKindParamDto extends createZodDto(
	DocumentKindParamSchema,
) {}

export class PutDocumentDto extends createZodDto(PutDocumentSchema) {}

export class MeResponseDto extends createZodDto(
	getSuccessResponseSchema(z.object({ id: z.string() })),
) {}

export class DocumentsResponseDto extends createZodDto(
	getSuccessResponseSchema(DocumentSchema.array()),
) {}

export class PutDocumentResponseDto extends createZodDto(
	getSuccessResponseSchema(z.object({ id: z.uuid(), version: z.int() })),
) {}

export class DeleteDocumentsResponseDto extends createZodDto(
	getSuccessResponseSchema(z.null()),
) {}
