import type { TemperSave } from '../../shared/types.js';
import { bondTier, localDate } from '../../renderer/stage/bond.js';
import { decayedGrudge, grudgeLevel } from '../../renderer/stage/temper.js';

const TONES = [
  '轻度记仇（短句带点懒散调侃，小别扭很快就过）',
  '中度记仇（扭头别扭中，嘴上带刺但正事照办，多哄几句才松口）',
  '重度记仇（还在生气，气泡简短冷淡，正事照办，不立刻转笑脸）',
];
const RELATIONSHIPS = [
  '初见试探（嘴更硬、略防备）',
  '混熟搭档（敢随口吐槽，心里其实护短）',
  '嘴硬护短（心里很惦记）',
  '老熟人（嘴硬但极偏爱）',
];

export function petState(save: TemperSave | null, wallNow: number, asleep: boolean): string | null {
  if (!save) return null;
  const hour = new Date(wallNow).getHours();
  const period = hour >= 22 || hour < 6 ? '深夜' : '白天';
  const count = save.woken.date === localDate(wallNow) ? save.woken.count : 0;
  const grudge = decayedGrudge(save.grudge, wallNow - save.savedAt);
  const tier = bondTier(save.bond?.points ?? 0);
  return [
    '[pet-state] 时段：' + period,
    '状态：' + (asleep ? '睡着了（半睁眼应答，打字不算吵醒）' : '醒着'),
    ...(count > 0 ? ['被吵醒：今日第' + count + '次'] : []),
    '脾气：' + TONES[grudgeLevel(grudge)],
    '关系：' + RELATIONSHIPS[tier],
  ].join('｜');
}
