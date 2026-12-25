import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const devices = pgTable("devices", {
  id: text("id").primaryKey(),
  publicId: text("public_id").notNull().unique(),
  name: text("name").notNull(),
  patientName: text("patient_name").notNull(),
  patientInitials: text("patient_initials").notNull(),
  timezone: text("timezone").notNull().default("UTC"),
  publicEnabled: boolean("public_enabled").notNull().default(true),
  hrLow: integer("hr_low").notNull().default(50),
  hrHigh: integer("hr_high").notNull().default(120),
  spo2Low: integer("spo2_low").notNull().default(92),
  fallImpactG: real("fall_impact_g").notNull().default(2.2),
  sustainedSeconds: integer("sustained_seconds").notNull().default(10),
  cooldownSeconds: integer("cooldown_seconds").notNull().default(15),
  offlineAfterSeconds: integer("offline_after_seconds").notNull().default(60),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const telemetrySamples = pgTable(
  "telemetry_samples",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" }).notNull(),
    heartRate: integer("heart_rate").notNull(),
    spo2: integer("spo2").notNull(),
    heartRateValid: boolean("heart_rate_valid").notNull().default(false),
    spo2Valid: boolean("spo2_valid").notNull().default(false),
    movementState: text("movement_state").notNull().default("steady"),
    accelMagnitude: real("accel_magnitude").notNull().default(0),
    gyroMagnitude: real("gyro_magnitude").notNull().default(0),
    buttonPressed: boolean("button_pressed").notNull().default(false),
  },
  (table) => [index("telemetry_samples_device_recorded_idx").on(table.deviceId, table.recordedAt)],
);

export const alerts = pgTable(
  "alerts",
  {
    id: text("id").primaryKey(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    status: text("status").notNull().default("active"),
    severity: text("severity").notNull().default("warning"),
    triggeredAt: timestamp("triggered_at", { withTimezone: true, mode: "date" }).notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true, mode: "date" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    heartRate: integer("heart_rate").notNull().default(0),
    spo2: integer("spo2").notNull().default(0),
    impactG: real("impact_g"),
    summary: text("summary").notNull(),
    note: text("note").notNull(),
    context: jsonb("context").$type<Record<string, unknown>>(),
  },
  (table) => [index("alerts_device_triggered_idx").on(table.deviceId, table.triggeredAt)],
);

export const deviceEvents = pgTable(
  "device_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    happenedAt: timestamp("happened_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    detail: text("detail").notNull(),
  },
  (table) => [index("device_events_device_happened_idx").on(table.deviceId, table.happenedAt)],
);

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: serial("id").primaryKey(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  label: text("label"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const adminUsers = pgTable("admin_users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").notNull().default("Primary caregiver"),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type DeviceRow = typeof devices.$inferSelect;
export type AlertRow = typeof alerts.$inferSelect;
export type TelemetryRow = typeof telemetrySamples.$inferSelect;
export type DeviceEventRow = typeof deviceEvents.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type AdminUserRow = typeof adminUsers.$inferSelect;
