/* Gerado provisoriamente (sem conta Convex ainda). `npx convex dev` substitui por tipos completos. */
import type { DataModelFromSchemaDefinition } from 'convex/server'
import type { GenericId } from 'convex/values'
import schema from '../schema'
export type DataModel = DataModelFromSchemaDefinition<typeof schema>
export type Id<T extends string> = GenericId<T>
export type Doc<T extends keyof DataModel> = DataModel[T]['document']
