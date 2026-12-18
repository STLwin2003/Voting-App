CREATE TYPE "public"."contestant_category" AS ENUM('KING', 'QUEEN');--> statement-breakpoint
CREATE TABLE "contestants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bib_number" varchar(100) NOT NULL,
	"name" varchar(255) NOT NULL,
	"major_id" uuid NOT NULL,
	"category" "contestant_category" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contestants_bib_number_unique" UNIQUE("bib_number")
);
--> statement-breakpoint
ALTER TABLE "contestants" ADD CONSTRAINT "contestants_major_id_majors_id_fk" FOREIGN KEY ("major_id") REFERENCES "public"."majors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contestants_major_id_idx" ON "contestants" USING btree ("major_id");--> statement-breakpoint
CREATE INDEX "contestants_category_idx" ON "contestants" USING btree ("category");