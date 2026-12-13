// CI 步骤：基于最新开奖数据重跑预测并落盘历史，同时对历史记录做命中与误排判定
// 用法：node scripts/update_predictions.mjs（需先由 export.py 生成 webapp/src/data.js）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA } from '../webapp/src/data.js';
import { predict } from '../webapp/src/lib/predict.js';
import {
  loadHistory,
  saveHistory,
  writeTextAtomic,
  needsNewSnapshot,
  createPredictionRecord,
  migratePredictionRecord,
  reconcilePredictionRecord,
} from './prediction_history.mjs';
import { buildGamePicks } from './picks.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const PRED_DIR = path.join(ROOT, 'predictions');
const PICKS_JSON = path.join(PRED_DIR, 'picks.json');
const OUT_JS_LIST = [
  path.join(ROOT, 'webapp', 'src', 'predHistory.js'),
  path.join(ROOT, 'h5', 'src', 'common', 'predHistory.js'),
];
const PICKS_OUT_JS_LIST = [
  path.join(ROOT, 'webapp', 'src', 'picks.js'),
  path.join(ROOT, 'h5', 'src', 'common', 'picks.js'),
];

const pad5 = (n) => String(n).padStart(5, '0');

function processGame(key) {
  const game = { ...DATA[key], tag: key };
  const draws = game.draws;
  const historyFile = path.join(PRED_DIR, key + '.json');
  const loaded = loadHistory(historyFile);
  const hist = {
    ...loaded,
    schemaVersion: 2,
    records: loaded.records.map(rec => migratePredictionRecord(rec, game)),
  };
  const latest = draws[draws.length - 1];
  const latestIssue = latest ? latest.i : null;
  const nextIssue = latestIssue ? pad5(parseInt(latestIssue, 10) + 1) : null;
  const drawOf = new Map(draws.map((d) => [d.i, d]));
  const now = new Date();

  // 已开奖的记录可幂等重算；未找到目标期开奖的旧预测保留并标记。
  hist.records = hist.records.map(rec => reconcilePredictionRecord(rec, drawOf.get(rec.issue), nextIssue, now));

  const prediction = predict(game, 'all');

  // 同一目标期只保留一份正式快照，不因策略升级而为旧期补建
  if (needsNewSnapshot(hist.records, nextIssue)) {
    hist.records.push(createPredictionRecord({
      issue: nextIssue,
      sourceLatestIssue: latestIssue,
      game,
      prediction,
      now,
    }));
  }

  hist.records.sort((a, b) => a.issue.localeCompare(b.issue));
  saveHistory(historyFile, hist);

  const pending = hist.records.filter(r => r.status === 'pending').length;
  const unevaluable = hist.records.filter(r => r.status === 'unevaluable').length;
  const evaluated = hist.records.filter(r => r.status === 'evaluated');
  const zeroFalse = evaluated.filter(r => r.zeroFalseExclusion).length;
  console.log(`[${key}] latest=${latestIssue} next=${nextIssue} records=${hist.records.length} pending=${pending} unevaluable=${unevaluable} evaluated=${evaluated.length} zeroFalse=${zeroFalse}`);
  return { records: hist.records, picks: buildGamePicks(game, prediction) };
}

fs.mkdirSync(PRED_DIR, { recursive: true });
const out = { ssq: processGame('ssq'), dlt: processGame('dlt') };
const picks = { ssq: out.ssq.picks, dlt: out.dlt.picks };
writeTextAtomic(PICKS_JSON, JSON.stringify(picks, null, 2) + '\n');
console.log('wrote', PICKS_JSON);
for (const f of OUT_JS_LIST) {
  writeTextAtomic(f, 'export const PRED_HISTORY = ' + JSON.stringify({ ssq: out.ssq.records, dlt: out.dlt.records }) + ';\n');
  console.log('wrote', f);
}
for (const f of PICKS_OUT_JS_LIST) {
  writeTextAtomic(f, 'export const PICKS = ' + JSON.stringify(picks) + ';\n');
  console.log('wrote', f);
}
