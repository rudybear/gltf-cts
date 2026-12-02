import type { FeatureModule } from "./types";

const modules = new Map<string, FeatureModule>();

export function registerFeature(m: FeatureModule): FeatureModule {
  if (modules.has(m.id)) throw new Error(`duplicate feature id ${m.id}`);
  modules.set(m.id, m);
  return m;
}
export const listFeatures = (): FeatureModule[] => [...modules.values()];
export const getFeature = (id: string): FeatureModule | undefined => modules.get(id);
