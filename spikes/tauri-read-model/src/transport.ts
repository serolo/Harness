import { invoke } from '@tauri-apps/api/core';

export const ROUTES = [
  'app:ping',
  'project:list',
  'workspace:list',
  'workspace:get',
] as const;

export type Route = (typeof ROUTES)[number];

export async function callReadModel(
  route: Route,
  request: unknown,
): Promise<unknown> {
  return invoke('read_model_call', { request: { route, payload: request } });
}

export async function runReadModelProof(): Promise<unknown> {
  return invoke('read_model_run_proof');
}
