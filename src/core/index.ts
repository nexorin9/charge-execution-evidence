/**
 * 内核统一出口：业务层（界面 / CLI / 写回）只从这里取能力。
 * src/core 不 import 任何 Electron / React / 数据库模块。
 */
export * from './types';
export * from './rules';
export * from './rules/engine';
export * from './assembler';
export * from './resolver';
export * from './sorting';
export * from './stateMachine';
export * from './multibatch';
export * from './evidence';
export * from './resolver/rejections';
export * from './semantics/lexicon';
export * from './validators/amount';
export * from './validators/coding';
export * from './validators/manifest';
export { assembleDailyChargeFact } from './handlers/daily';
export * from './handlers/daily-policy';
