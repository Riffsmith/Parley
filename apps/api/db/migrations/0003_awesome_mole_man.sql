CREATE TABLE "diagram_thread_replies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diagram_thread_replies_body_check" CHECK (length(btrim("diagram_thread_replies"."body")) between 1 and 2000)
);
--> statement-breakpoint
CREATE TABLE "diagram_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diagram_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"anchor_kind" text NOT NULL,
	"anchor_id" text NOT NULL,
	"anchor_label" text NOT NULL,
	"body" text NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diagram_threads_anchor_kind_check" CHECK ("diagram_threads"."anchor_kind" in ('node', 'edge')),
	CONSTRAINT "diagram_threads_anchor_id_check" CHECK (length("diagram_threads"."anchor_id") between 1 and 128),
	CONSTRAINT "diagram_threads_anchor_label_check" CHECK (length("diagram_threads"."anchor_label") <= 200),
	CONSTRAINT "diagram_threads_body_check" CHECK (length(btrim("diagram_threads"."body")) between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "diagram_thread_replies" ADD CONSTRAINT "diagram_thread_replies_thread_id_diagram_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."diagram_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_thread_replies" ADD CONSTRAINT "diagram_thread_replies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_threads" ADD CONSTRAINT "diagram_threads_diagram_id_diagrams_id_fk" FOREIGN KEY ("diagram_id") REFERENCES "public"."diagrams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_threads" ADD CONSTRAINT "diagram_threads_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_threads" ADD CONSTRAINT "diagram_threads_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diagram_thread_replies_thread_id_idx" ON "diagram_thread_replies" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "diagram_threads_diagram_id_idx" ON "diagram_threads" USING btree ("diagram_id");