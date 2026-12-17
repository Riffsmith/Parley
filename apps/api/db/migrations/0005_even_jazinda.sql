CREATE TABLE "diagram_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diagram_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"title" text NOT NULL,
	"explanation" text NOT NULL,
	"revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diagram_decisions_title_check" CHECK (length(btrim("diagram_decisions"."title")) between 1 and 120),
	CONSTRAINT "diagram_decisions_explanation_check" CHECK (length(btrim("diagram_decisions"."explanation")) between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "diagram_decisions" ADD CONSTRAINT "diagram_decisions_diagram_id_diagrams_id_fk" FOREIGN KEY ("diagram_id") REFERENCES "public"."diagrams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_decisions" ADD CONSTRAINT "diagram_decisions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diagram_decisions_diagram_id_idx" ON "diagram_decisions" USING btree ("diagram_id");--> statement-breakpoint
ALTER TABLE "diagram_revisions" ADD CONSTRAINT "diagram_revisions_id_diagram_id_unique" UNIQUE("id","diagram_id");--> statement-breakpoint
-- The composite FK below references diagram_revisions(id, diagram_id), so the
-- unique constraint must exist first; drizzle-kit emitted these in the opposite
-- order, which PostgreSQL would reject.
ALTER TABLE "diagram_decisions" ADD CONSTRAINT "diagram_decisions_revision_id_diagram_id_fk" FOREIGN KEY ("revision_id","diagram_id") REFERENCES "public"."diagram_revisions"("id","diagram_id") ON DELETE cascade ON UPDATE no action;