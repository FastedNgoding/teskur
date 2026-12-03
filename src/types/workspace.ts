import { z } from 'zod';
import { AuthConfigSchema, KeyValueItemSchema, RequestSpec } from './request.js';

export const RefreshHookSchema = z.object({
  enabled: z.boolean().default(true),
  refreshRequestId: z.string().optional(),
  oauth2: AuthConfigSchema.optional(),
  retryOn401: z.boolean().default(true),
});
export type RefreshHook = z.infer<typeof RefreshHookSchema>;

export const CollectionConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  auth: AuthConfigSchema.optional(),
  headers: z.array(KeyValueItemSchema).optional(),
  variables: z.record(z.string()).optional(),
  on401: RefreshHookSchema.optional(),
});
export type CollectionConfig = z.infer<typeof CollectionConfigSchema>;

export const WorkspaceConfigSchema = z.object({
  version: z.literal(1).default(1),
  name: z.string().default('teskur-workspace'),
  defaultEnvironment: z.string().default('local'),
  auth: AuthConfigSchema.optional(),
  on401: RefreshHookSchema.optional(),
});
export type WorkspaceConfig = z.infer<typeof WorkspaceConfigSchema>;

export const EnvironmentDataSchema = z.object({
  name: z.string().min(1),
  variables: z.record(z.string()).default({}),
});
export type EnvironmentData = z.infer<typeof EnvironmentDataSchema>;

export interface LoadedEnvironment {
  name: string;
  shared: Record<string, string>;
  local: Record<string, string>;
  merged: Record<string, string>;
}

export interface WorkspaceSnapshot {
  rootDir: string;
  config: WorkspaceConfig;
  collections: CollectionConfig[];
  requests: RequestSpec[];
  environments: LoadedEnvironment[];
}
