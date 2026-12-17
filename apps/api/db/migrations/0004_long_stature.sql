CREATE TABLE "diagram_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diagram_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"name" text NOT NULL,
	"version" integer NOT NULL,
	"document" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diagram_revisions_name_check" CHECK (length(btrim("diagram_revisions"."name")) between 1 and 120),
	CONSTRAINT "diagram_revisions_version_check" CHECK ("diagram_revisions"."version" >= 1),
	CONSTRAINT "diagram_revisions_document_object_check" CHECK (jsonb_typeof("diagram_revisions"."document") = 'object')
);
--> statement-breakpoint
ALTER TABLE "diagram_revisions" ADD CONSTRAINT "diagram_revisions_diagram_id_diagrams_id_fk" FOREIGN KEY ("diagram_id") REFERENCES "public"."diagrams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_revisions" ADD CONSTRAINT "diagram_revisions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diagram_revisions_diagram_id_idx" ON "diagram_revisions" USING btree ("diagram_id");