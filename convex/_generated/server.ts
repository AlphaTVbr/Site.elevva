/* Gerado provisoriamente (sem conta Convex ainda), igual ao que o `npx convex dev` gera: builders tipados pelo schema. */
import {
  queryGeneric, mutationGeneric, actionGeneric, internalQueryGeneric, internalMutationGeneric, internalActionGeneric, httpActionGeneric,
  type QueryBuilder, type MutationBuilder, type ActionBuilder, type GenericQueryCtx, type GenericMutationCtx, type GenericActionCtx,
  type GenericDatabaseReader, type GenericDatabaseWriter,
} from 'convex/server'
import type { DataModel } from './dataModel'
export const query = queryGeneric as QueryBuilder<DataModel, 'public'>
export const internalQuery = internalQueryGeneric as QueryBuilder<DataModel, 'internal'>
export const mutation = mutationGeneric as MutationBuilder<DataModel, 'public'>
export const internalMutation = internalMutationGeneric as MutationBuilder<DataModel, 'internal'>
export const action = actionGeneric as ActionBuilder<DataModel, 'public'>
export const internalAction = internalActionGeneric as ActionBuilder<DataModel, 'internal'>
export const httpAction = httpActionGeneric
export type QueryCtx = GenericQueryCtx<DataModel>
export type MutationCtx = GenericMutationCtx<DataModel>
export type ActionCtx = GenericActionCtx<DataModel>
export type DatabaseReader = GenericDatabaseReader<DataModel>
export type DatabaseWriter = GenericDatabaseWriter<DataModel>
