CREATE TABLE "user_document" (
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"document_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"version" bigint NOT NULL,
	"data" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_document_user_id_kind_pk" PRIMARY KEY("user_id","kind")
);
