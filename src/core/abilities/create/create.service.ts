// core/services/createWithHooks.simple.ts
import { Prisma, PrismaClient } from '@prisma/client';

type AnyPrisma = PrismaClient | Prisma.TransactionClient;

// Sadece create metodu olan delegeler (game, item, category, caravanRotation, ...)
type PrismaKey<C> = {
  [K in keyof C]: C[K] extends { create(args: any): any } ? K : never;
}[keyof C];

// Seçilen delegenin create argümanları / data / dönüş tipleri
type CreateArgs<C, PK extends keyof C> = C[PK] extends { create(args: infer A): any } ? A : never;

type CreateData<C, PK extends keyof C> = CreateArgs<C, PK> extends { data: infer D } ? D : never;

type CreateResult<C, PK extends keyof C> = C[PK] extends { create(args: any): Promise<infer R> }
  ? R
  : C[PK] extends { create(args: any): infer R }
    ? R
    : never;

// Hook imzaları (sadece cmd ve entity, ve entity döndürürler)
export type ToEntity<Cmd, E> = (cmd: Cmd) => Promise<E> | E;
export type OnBefore<Cmd, E> = (cmd: Cmd, entity: E) => Promise<E> | E;
export type OnAfter<Cmd, E> = (cmd: Cmd, entity: E) => Promise<E> | E;
export type ToModel<E, Model> = (entity: E) => Promise<Model> | Model;

export interface CreateHooks<
  C extends AnyPrisma,
  M extends PrismaKey<C>,
  Cmd,
  EIn extends CreateData<C, M>, // prisma.create için gidecek entity
  EOut extends CreateResult<C, M>, // prisma.create'ten dönen entity
  Model,
> {
  toEntity: ToEntity<Cmd, EIn>; // ZORUNLU
  toModel: ToModel<EOut, Model>; // ZORUNLU
  onBeforeCreate?: OnBefore<Cmd, EIn>; // OPSİYONEL (varsayılan: identity)
  onAfterCreate?: OnAfter<Cmd, EOut>; // OPSİYONEL (varsayılan: identity)
}

export async function create<
  C extends AnyPrisma,
  PK extends PrismaKey<C>,
  Cmd,
  EIn extends CreateData<C, PK>,
  EOut extends CreateResult<C, PK>,
  Model,
>(db: C, model: PK, cmd: Cmd, hooks: CreateHooks<C, PK, Cmd, EIn, EOut, Model>): Promise<Model> {
  // ✓ Varsayılan identity hook'lar
  const {
    toEntity,
    toModel,
    onBeforeCreate = ((_, e) => e) as OnBefore<Cmd, EIn>,
    onAfterCreate = ((_, e) => e) as OnAfter<Cmd, EOut>,
  } = hooks;

  // 1) Command → Entity (CreateInput)
  const baseEntity = await toEntity(cmd);

  // 2) onBefore(cmd, entity) → entity
  const entityForCreate = await onBeforeCreate(cmd, baseEntity);

  // 3) prisma.<model>.create({ data: entity })
  // @ts-expect-error: dinamik delegate erişimi (model anahtarı tip ile kısıtlı)
  const created: EOut = await db[model].create({ data: entityForCreate });

  // 4) onAfter(cmd, createdEntity) → createdEntity
  const finalEntity = await onAfterCreate(cmd, created);

  // 5) toModel(finalEntity) → Model
  return toModel(finalEntity);
}
