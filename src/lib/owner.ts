/**
 * 数据归属常量。
 *
 * 一期/二期为本人单机使用，所有实体写 LOCAL_OWNER；
 * 三期接入多用户时，只需把 currentOwner() 改为读取登录用户 id 即可，
 * 业务层与存储层无需改动（owner 只是数据字段，不参与同步合并键）。
 */
export const LOCAL_OWNER = 'local'

/** 当前数据归属；三期改为从 auth 读取真实用户 id */
export function currentOwner(): string {
  return LOCAL_OWNER
}

/** 所有 store 名（db.ts 未导出 StoreName 运行时值，此处用本地常量保持单一来源） */
export const ALL_STORES = [
  'mistakes', 'docs', 'mothers', 'plans', 'categories', 'folders', 'papers', 'practiceRecords', 'bank',
] as const
