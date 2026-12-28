import { fail } from "./util.js";

export const BUSINESS_SECTORS = [
  { id: "agriculture", name: "Agriculture and Food" },
  { id: "mining", name: "Mining and Resources" },
  { id: "construction", name: "Construction and Property" },
  { id: "manufacturing", name: "Manufacturing and Crafts" },
  { id: "retail", name: "Retail and Trade" },
  { id: "transport", name: "Transport and Logistics" },
  { id: "technology", name: "Technology and Media" },
  { id: "finance", name: "Finance and Professional Services" },
  { id: "health", name: "Health and Education" },
  { id: "leisure", name: "Leisure and Entertainment" },
] as const;

const SECTOR_IDS = new Set<string>(BUSINESS_SECTORS.map((s) => s.id));

export function sectorName(id: unknown): string {
  const key = String(id ?? "");
  return BUSINESS_SECTORS.find((s) => s.id === key)?.name ?? "Retail and Trade";
}

export function requireSector(value: unknown): string {
  const id = String(value ?? "").trim().toLowerCase();
  if (!SECTOR_IDS.has(id)) fail("invalid", "Pick a business sector from the list");
  return id;
}
