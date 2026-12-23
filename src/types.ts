import { z } from 'zod';

export const principalSchema = z.string().max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*@[A-Za-z0-9][A-Za-z0-9.-]*$/);
export const aliasSchema = z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
export const settingsSchema = z.object({
  enabled: z.boolean().default(false),
  principal: z.union([z.literal(''), principalSchema]).default(''),
  sshHosts: z.string().max(2048).default(''),
  allowReacquire: z.boolean().default(false),
  renewBeforeMinutes: z.number().int().min(5).max(720).default(60),
}).strict();
export type Settings = z.infer<typeof settingsSchema>;
// Zod 的 partial 不会移除字段内部默认值，增量更新必须显式移除默认值。
export const patchSchema = z.object({
  enabled: settingsSchema.shape.enabled.removeDefault().optional(),
  principal: settingsSchema.shape.principal.removeDefault().optional(),
  sshHosts: settingsSchema.shape.sshHosts.removeDefault().optional(),
  allowReacquire: settingsSchema.shape.allowReacquire.removeDefault().optional(),
  renewBeforeMinutes: settingsSchema.shape.renewBeforeMinutes.removeDefault().optional(),
}).strict();

export interface Ticket {
  principal: string;
  cache: string;
  expiresAt: number;
  renewUntil: number | null;
  renewable: boolean;
}
export const checkResultSchema = z.object({
  phase: z.enum(['disabled', 'pending', 'healthy', 'renewed', 'reacquired', 'needs-login',
    'identity-mismatch', 'retrying', 'backoff', 'error']),
  message: z.string().max(1024), checkedAt: z.number().finite(),
  expiresAt: z.number().finite().optional(), nextRetryAt: z.number().finite().optional(),
  failures: z.number().int().min(0).max(8).optional(),
}).strict();
export type CheckResult = z.infer<typeof checkResultSchema>;
export const discoverySchema = z.object({ aliases: z.array(z.string()), failed: z.array(z.string()), error: z.boolean() });
export type Discovery = z.infer<typeof discoverySchema>;
export const snapshotSchema = z.object({
  ticketError: z.string().max(1024).optional(),
  settings: settingsSchema, serviceLoaded: z.boolean(), lastCheck: checkResultSchema.nullable(),
  ticket: z.object({ principal: z.string(), expiresAt: z.number(), renewable: z.boolean(), renewUntil: z.number().nullable() }).nullable(),
  discovery: discoverySchema,
});
export type Snapshot = z.infer<typeof snapshotSchema>;
export const statusDataSchema = snapshotSchema.extend({ result: checkResultSchema.optional() });
export type StatusData = z.infer<typeof statusDataSchema>;
export interface CommandResult { code: number; stdout: string; stderr: string; timedOut: boolean }
export type Runner = (file: string, args: string[], timeoutMs?: number) => Promise<CommandResult>;
export interface Credentials {
  inspect(): Promise<Ticket | null>;
  renew(ticket: Ticket): Promise<CommandResult>;
  acquire(principal: string, cache?: string): Promise<CommandResult>;
}
export interface Supervisor { install(): Promise<void>; remove(): Promise<void>; loaded(): Promise<boolean> }
