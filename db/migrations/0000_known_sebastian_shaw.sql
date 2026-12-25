CREATE TABLE "admin_users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" text DEFAULT 'Primary caregiver' NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" text PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"severity" text DEFAULT 'warning' NOT NULL,
	"triggered_at" timestamp with time zone NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"heart_rate" integer DEFAULT 0 NOT NULL,
	"spo2" integer DEFAULT 0 NOT NULL,
	"impact_g" real,
	"summary" text NOT NULL,
	"note" text NOT NULL,
	"context" jsonb
);
--> statement-breakpoint
CREATE TABLE "device_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"kind" text NOT NULL,
	"happened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"detail" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"name" text NOT NULL,
	"patient_name" text NOT NULL,
	"patient_initials" text NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"public_enabled" boolean DEFAULT true NOT NULL,
	"hr_low" integer DEFAULT 50 NOT NULL,
	"hr_high" integer DEFAULT 120 NOT NULL,
	"spo2_low" integer DEFAULT 92 NOT NULL,
	"fall_impact_g" real DEFAULT 2.2 NOT NULL,
	"sustained_seconds" integer DEFAULT 10 NOT NULL,
	"cooldown_seconds" integer DEFAULT 15 NOT NULL,
	"offline_after_seconds" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devices_public_id_unique" UNIQUE("public_id")
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "telemetry_samples" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"heart_rate" integer NOT NULL,
	"spo2" integer NOT NULL,
	"heart_rate_valid" boolean DEFAULT false NOT NULL,
	"spo2_valid" boolean DEFAULT false NOT NULL,
	"movement_state" text DEFAULT 'steady' NOT NULL,
	"accel_magnitude" real DEFAULT 0 NOT NULL,
	"gyro_magnitude" real DEFAULT 0 NOT NULL,
	"button_pressed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_events" ADD CONSTRAINT "device_events_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telemetry_samples" ADD CONSTRAINT "telemetry_samples_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alerts_device_triggered_idx" ON "alerts" USING btree ("device_id","triggered_at");--> statement-breakpoint
CREATE INDEX "device_events_device_happened_idx" ON "device_events" USING btree ("device_id","happened_at");--> statement-breakpoint
CREATE INDEX "telemetry_samples_device_recorded_idx" ON "telemetry_samples" USING btree ("device_id","recorded_at");