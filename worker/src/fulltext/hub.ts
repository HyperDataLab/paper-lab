import { HubPdfResponse, HubRequestsResponse, HubStatusResponse } from '../../../src/core/schemas/fetchHub';
import type { z } from 'zod';

/** The optional Paper Fetch Hub service binding implements these RPC methods directly. */
export interface FetchHub {
  requests(input: {
    items: { doi: string; tag?: string }[];
    email: string;
  }): Promise<z.output<typeof HubRequestsResponse>>;
  status(input: { doiKeys: string[] }): Promise<z.output<typeof HubStatusResponse>>;
  pdf(input: { doiKey: string; email: string }): Promise<z.output<typeof HubPdfResponse>>;
}

export function configuredHub(binding?: FetchHub): FetchHub | undefined {
  if (!binding) return undefined;
  return {
    requests: async (input) => HubRequestsResponse.parse(await binding.requests(input)),
    status: async (input) => HubStatusResponse.parse(await binding.status(input)),
    pdf: async (input) => HubPdfResponse.parse(await binding.pdf(input)),
  };
}
