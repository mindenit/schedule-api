import {
	Body,
	Controller,
	Delete,
	Get,
	HttpStatus,
	Param,
	Put,
	UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ZodValidationException } from 'nestjs-zod'
import { UserId } from 'src/common/decorators/user-id.decorator'
import { ZodResultResponse } from 'src/common/decorators/zod-result-response.decorator'
import { AppException } from 'src/common/exceptions/app.exception'
import { MeErrorCodes } from 'src/common/exceptions/error-codes'
import { AuthGuard } from 'src/common/guards/auth.guard'
import { UserRateLimitGuard } from 'src/common/guards/user-rate-limit.guard'
import { ZodError } from 'zod'

import {
	DeleteDocumentsResponseDto,
	DocumentKindParamDto,
	DocumentsResponseDto,
	MeResponseDto,
	PutDocumentDto,
	PutDocumentResponseDto,
} from './dtos/me.dto'
import { MeRepository } from './me.repository'
import { DOCUMENT_SCHEMAS } from './me.schema'

// Constants
const MAX_VALIDATION_ISSUES = 20

@ApiTags('Me')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('me')
export class MeController {
	constructor(private readonly meRepository: MeRepository) {}

	@ApiOperation({ summary: 'Get the signed-in user' })
	@ZodResultResponse({ status: HttpStatus.OK, type: MeResponseDto })
	@Get()
	getMe(@UserId() userId: string) {
		return { id: userId }
	}

	@ApiOperation({ summary: "Get all of the user's synced documents" })
	@ZodResultResponse({ status: HttpStatus.OK, type: DocumentsResponseDto })
	@Get('documents')
	getDocuments(@UserId() userId: string) {
		return this.meRepository.findDocuments(userId)
	}

	@ApiOperation({
		summary: 'Create or replace a synced document',
		description:
			'Send the version last seen, 0 to create. A stale version gets 409: read the documents again, merge and retry.',
	})
	@ZodResultResponse({ status: HttpStatus.OK, type: PutDocumentResponseDto })
	@UseGuards(UserRateLimitGuard)
	@Put('documents/:kind')
	async putDocument(
		@UserId() userId: string,
		@Param() { kind }: DocumentKindParamDto,
		@Body() body: PutDocumentDto,
	) {
		// eslint-disable-next-line security/detect-object-injection -- kind is a validated enum
		const parsed = DOCUMENT_SCHEMAS[kind].safeParse(body.data)

		if (!parsed.success) {
			throw new ZodValidationException(
				new ZodError(parsed.error.issues.slice(0, MAX_VALIDATION_ISSUES)),
			)
		}

		const version = await this.meRepository.saveDocument(
			userId,
			kind,
			body.version,
			parsed.data,
		)

		if (version === null) {
			throw new AppException(
				MeErrorCodes.DOCUMENT_VERSION_CONFLICT,
				'The document was changed since this version',
				HttpStatus.CONFLICT,
			)
		}

		return { version }
	}

	@ApiOperation({ summary: "Erase all of the user's synced documents" })
	@ZodResultResponse({
		status: HttpStatus.OK,
		type: DeleteDocumentsResponseDto,
	})
	@Delete('documents')
	async deleteDocuments(@UserId() userId: string) {
		await this.meRepository.deleteDocuments(userId)
		return null
	}
}
