ALTER TYPE "public"."pipeline_run_status" ADD VALUE 'running' BEFORE 'success';--> statement-breakpoint
ALTER TABLE "ksa_institutions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "paper_analyses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "paper_institutions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "papers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pipeline_runs" ENABLE ROW LEVEL SECURITY;