// 每日 3 注：在排除模型的基础上，按和值区间与形态约束挑选 3 组号码
// 只依赖当期数据与模型打分，不含时间戳，保证重复执行结果一致（幂等）

const PLAN = {
  ssq: { bands: [[75, 92], [93, 108], [109, 135]], overlap: 2 },
  dlt: { bands: [[70, 84], [85, 99], [100, 125]], overlap: 1 },
};

const overlapCount = (a, b) => a.filter((n) => b.includes(n)).length;

function buildCombos(pool, count, boundary, maxSum) {
  const nums = pool.slice().sort((a, b) => a.n - b.n);
  const out = [];
  const pick = [];
  const walk = (start, sum, odd) => {
    if (pick.length === count) {
      const zones = [0, 0, 0];
      for (const x of pick) zones[Math.min(2, Math.floor((x.n - 1) / boundary))]++;
      if (zones.some((z) => z < 1 || z > 3)) return;
      if (odd < 2 || odd > count - 2) return;
      out.push({ combo: pick.map((x) => x), sum });
      return;
    }
    for (let i = start; i < nums.length; i++) {
      const s = sum + nums[i].n;
      if (s > maxSum) break;
      pick.push(nums[i]);
      walk(i + 1, s, odd + (nums[i].n % 2));
      pick.pop();
    }
  };
  walk(0, 0, 0);
  return out;
}

export function buildGamePicks(game, prediction) {
  const { mainRange: R, mainCount: C, extraRange: XR, extraCount: XC } = game;
  const plan = PLAN[game.tag];
  if (!plan) throw new Error(`未知彩种: ${game.tag}`);

  const latest = game.draws[game.draws.length - 1];
  const nextIssue = String(parseInt(latest.i, 10) + 1).padStart(5, '0');
  const leastMain = new Set(prediction.mainNot.slice(0, Math.min(8, R - C)).map((x) => x.n));
  const leastExtra = new Set(prediction.extraNot.slice(0, Math.min(4, XR - XC)).map((x) => x.n));

  const boundary = Math.ceil(R / 3);
  const maxSum = plan.bands[plan.bands.length - 1][1];
  const combos = buildCombos(prediction.mainNot.filter((x) => !leastMain.has(x.n)), C, boundary, maxSum);

  const chosen = [];
  for (const [lo, hi] of plan.bands) {
    let best = null;
    for (const item of combos) {
      if (item.sum < lo || item.sum > hi) continue;
      const nums = item.combo.map((x) => x.n);
      if (chosen.some((prev) => overlapCount(prev.nums, nums) > plan.overlap)) continue;
      const score = item.combo.reduce((s, x) => s + x.pDraw, 0);
      if (!best || score > best.score) best = { nums, combo: item.combo, score, sum: item.sum };
    }
    if (!best) throw new Error(`${game.tag} 在 ${lo}-${hi} 和值区间没有可用组合`);
    chosen.push(best);
  }

  const rankedExtras = prediction.extraNot
    .filter((x) => !leastExtra.has(x.n))
    .slice()
    .sort((a, b) => b.pDraw - a.pDraw);
  const extraPool = rankedExtras.slice(0, XC * chosen.length).map((x) => x.n);
  if (extraPool.length < XC * chosen.length) throw new Error(`${game.tag} 副区可用号码不足`);

  const bigBound = Math.floor((R + 1) / 2);
  const picks = chosen.map((c, i) => {
    const main = c.nums.slice().sort((a, b) => a - b);
    const extra = extraPool.slice(i * XC, (i + 1) * XC).sort((a, b) => a - b);
    const zones = [0, 0, 0];
    for (const n of main) zones[Math.min(2, Math.floor((n - 1) / boundary))]++;
    return {
      main,
      extra,
      sum: c.sum,
      odd: main.filter((n) => n % 2).length,
      even: C - main.filter((n) => n % 2).length,
      big: main.filter((n) => n > bigBound).length,
      small: C - main.filter((n) => n > bigBound).length,
      zones,
      avgP: +(c.score / C * 100).toFixed(1),
    };
  });

  validate(game, picks, leastMain, leastExtra);
  return { nextIssue, latestIssue: latest.i, latestDate: latest.d, picks };
}

function validate(game, picks, leastMain, leastExtra) {
  const { mainRange: R, mainCount: C, extraRange: XR, extraCount: XC } = game;
  if (picks.length !== 3) throw new Error(`${game.tag} 应生成 3 注，实际 ${picks.length}`);
  for (const p of picks) {
    const mainOk = p.main.length === C && new Set(p.main).size === C && p.main.every((n) => n >= 1 && n <= R);
    const extraOk = p.extra.length === XC && new Set(p.extra).size === XC && p.extra.every((n) => n >= 1 && n <= XR);
    const clearOk = p.main.every((n) => !leastMain.has(n)) && p.extra.every((n) => !leastExtra.has(n));
    if (!mainOk || !extraOk || !clearOk) throw new Error(`${game.tag} 号码校验失败: ${JSON.stringify(p)}`);
  }
}
