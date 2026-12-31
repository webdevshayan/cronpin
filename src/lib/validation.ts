import { z } from "zod";
import { validateCron } from "@/lib/schedule";

/**
 * Zod schemas for every input surface. Errors return 400 with the message.
 */

const cronField = z
  .string()
  .trim()
  .min(1, "schedule_cron is required")
  .max(100)
  .refine((v) => validateCron(v) === null, "invalid cron expression");

const webhookUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === "" || /^https?:\/\//i.test(v), "webhook URL must start with http:// or https://")
  .transform((v) => (v === "" ? undefined : v))
  .optional();

export const alertChannelsSchema = z.object({
  telegram: z.boolean().optional(),
  slack: z.boolean().optional(),
  email: z.boolean().optional(),
  discord_webhook_url: webhookUrl,
});

export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().max(200).pipe(z.string().email("invalid email address")),
  password: z.string().min(8, "password must be at least 8 characters").max(200),
  admin_password: z.string().max(200).optional().default(""),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(200).pipe(z.string().email("invalid email address")),
  password: z.string().min(1, "password is required").max(200),
});

export const createMonitorSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(80),
  schedule_cron: cronField,
  grace_seconds: z.coerce.number().int().min(0).max(86400).default(300),
  alert_channels: alertChannelsSchema.default({}),
  slack_webhook_url: webhookUrl,
  status_page_enabled: z.boolean().default(false),
});

export const updateMonitorSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  schedule_cron: cronField.optional(),
  grace_seconds: z.coerce.number().int().min(0).max(86400).optional(),
  alert_channels: alertChannelsSchema.optional(),
  slack_webhook_url: webhookUrl,
  status_page_enabled: z.boolean().optional(),
  status: z.enum(["up", "paused"]).optional(),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateMonitorInput = z.infer<typeof createMonitorSchema>;
export type UpdateMonitorInput = z.infer<typeof updateMonitorSchema>;
