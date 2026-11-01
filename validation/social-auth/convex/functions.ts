import {
  mutationGeneric,
  queryGeneric,
  internalMutationGeneric,
  internalQueryGeneric,
  internalActionGeneric,
  componentsGeneric,
  type DataModelFromSchemaDefinition,
  type MutationBuilder,
  type QueryBuilder,
  type ActionBuilder,
} from 'convex/server';
import type { ComponentApi } from '@convex-dev/better-auth/_generated/component.js';
import type schema from './schema';

// Equivalent typed builders to codegen, allowing typechecking before the proof
// has run. The disposable copy gets its own normal generated component files.
export type DataModel = DataModelFromSchemaDefinition<typeof schema>;
export const mutation = mutationGeneric as MutationBuilder<DataModel, 'public'>;
export const query = queryGeneric as QueryBuilder<DataModel, 'public'>;
export const internalMutation = internalMutationGeneric as MutationBuilder<DataModel, 'internal'>;
export const internalQuery = internalQueryGeneric as QueryBuilder<DataModel, 'internal'>;
export const internalAction = internalActionGeneric as ActionBuilder<DataModel, 'internal'>;
export const components = componentsGeneric() as unknown as { betterAuth: ComponentApi };
