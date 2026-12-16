CREATE TABLE "diagram_operation_receipts" (
	"diagram_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"op_id" text NOT NULL,
	"operation" jsonb NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "diagram_operation_receipts_diagram_id_actor_id_op_id_pk" PRIMARY KEY("diagram_id","actor_id","op_id")
);
--> statement-breakpoint
ALTER TABLE "diagram_operation_receipts" ADD CONSTRAINT "diagram_operation_receipts_diagram_id_diagrams_id_fk" FOREIGN KEY ("diagram_id") REFERENCES "public"."diagrams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_operation_receipts" ADD CONSTRAINT "diagram_operation_receipts_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;