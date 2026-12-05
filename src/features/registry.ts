import type { FeatureModule } from "./types";

const modules = new Map<string, FeatureModule>();

export function registerFeature(m: FeatureModule): FeatureModule {
  if (modules.has(m.id)) throw new Error(`duplicate feature id ${m.id}`);
  modules.set(m.id, m);
  return m;
}
export const listFeatures = (): FeatureModule[] => [...modules.values()];
export const getFeature = (id: string): FeatureModule | undefined => modules.get(id);
/** Replace a registered module (same id): the nightly matrix run re-plans the matrix modules with every trigger / value class. */
export function replaceFeature(m: FeatureModule): FeatureModule {
  if (!modules.has(m.id)) throw new Error(`unknown feature id ${m.id}`);
  modules.set(m.id, m);
  return m;
}
