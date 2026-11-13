import { db, Campaign, MeterRecord } from '../db/db';

export const ANOMALY_LIMIT_M3 = 30;
export const MIN_HISTORY_FOR_HIGH_NORMAL = 2;
export const HIGH_CONSUMPTION_TOLERANCE = 1.4;

export type ConsumptionStatus = 'ok' | 'high-normal' | 'anomaly' | 'no-base';

export interface Consumption {
  previousIndex: number | null;
  consumption: number | null;
  status: ConsumptionStatus;
}

export interface RecordLike {
  towerId: string;
  aptCode: string;
  index?: number | null;
}

export function keyOf(towerId: string, aptCode: string): string {
  return `${towerId}:${aptCode}`;
}

export function selectPreviousCampaign(
  campaigns: Campaign[],
  current: Campaign,
): Campaign | null {
  const prev = campaigns
    .filter(
      (c) =>
        c.id !== current.id &&
        (c.year < current.year || (c.year === current.year && c.month < current.month)),
    )
    .sort((a, b) => b.year - a.year || b.month - a.month)[0];
  return prev ?? null;
}

export function isHighConsumptionNormal(
  consumption: number,
  history: readonly number[] | undefined,
): boolean {
  if (consumption <= ANOMALY_LIMIT_M3) return false;
  if (!history || history.length < MIN_HISTORY_FOR_HIGH_NORMAL) return false;
  const valid = history.filter((v) => v >= 0);
  if (valid.length < MIN_HISTORY_FOR_HIGH_NORMAL) return false;
  const avg = valid.reduce((sum, v) => sum + v, 0) / valid.length;
  if (avg <= ANOMALY_LIMIT_M3) return false;
  return consumption <= avg * HIGH_CONSUMPTION_TOLERANCE;
}

export function buildHistoryMap(
  orderedPrevCampaigns: Campaign[],
  recordsByCampaignId: Map<number, MeterRecord[]>,
): Map<string, number[]> {
  const historyByKey = new Map<string, number[]>();
  for (let i = 1; i < orderedPrevCampaigns.length; i++) {
    const prev = orderedPrevCampaigns[i - 1];
    const curr = orderedPrevCampaigns[i];
    if (!prev.id || !curr.id) continue;
    const prevRecs = recordsByCampaignId.get(prev.id) ?? [];
    const currRecs = recordsByCampaignId.get(curr.id) ?? [];
    const prevMap = new Map<string, number>();
    for (const r of prevRecs) {
      if (r.index !== null && r.index !== undefined) {
        prevMap.set(keyOf(r.towerId, r.aptCode), r.index);
      }
    }
    for (const r of currRecs) {
      if (r.index === null || r.index === undefined) continue;
      const key = keyOf(r.towerId, r.aptCode);
      const prevIdx = prevMap.get(key);
      if (prevIdx === undefined) continue;
      const diff = r.index - prevIdx;
      if (diff < 0) continue;
      const list = historyByKey.get(key);
      if (list) {
        list.push(diff);
      } else {
        historyByKey.set(key, [diff]);
      }
    }
  }
  return historyByKey;
}

export function computeConsumption(
  records: RecordLike[],
  prevIndexByKey: Map<string, number | null | undefined>,
  historyByKey?: Map<string, number[]>,
): Map<string, Consumption> {
  const map = new Map<string, Consumption>();
  for (const r of records) {
    const key = keyOf(r.towerId, r.aptCode);
    const prevIdx = prevIndexByKey.has(key) ? (prevIndexByKey.get(key) ?? null) : null;
    const curIdx = r.index ?? null;
    let consumption: number | null = null;
    let status: ConsumptionStatus = 'no-base';
    if (prevIdx !== null && curIdx !== null) {
      consumption = curIdx - prevIdx;
      if (consumption < 0) {
        status = 'anomaly';
      } else if (consumption > ANOMALY_LIMIT_M3) {
        status = isHighConsumptionNormal(consumption, historyByKey?.get(key))
          ? 'high-normal'
          : 'anomaly';
      } else {
        status = 'ok';
      }
    }
    map.set(key, { previousIndex: prevIdx, consumption, status });
  }
  return map;
}

export async function loadConsumption(
  campaign: Campaign,
  records: RecordLike[],
): Promise<Map<string, Consumption>> {
  const campaigns = await db.campaigns.toArray();
  const orderedPrev = campaigns
    .filter(
      (c) =>
        c.id !== campaign.id &&
        (c.year < campaign.year || (c.year === campaign.year && c.month < campaign.month)),
    )
    .sort((a, b) => a.year - b.year || a.month - b.month);

  const prev = orderedPrev[orderedPrev.length - 1] ?? null;
  if (!prev || !prev.id) {
    return computeConsumption(records, new Map());
  }

  const recordsByCampaignId = new Map<number, MeterRecord[]>();
  await Promise.all(
    orderedPrev.map(async (c) => {
      if (!c.id) return;
      const recs = await db.records.where('campaignId').equals(c.id).toArray();
      recordsByCampaignId.set(c.id, recs);
    }),
  );

  const prevRecords = recordsByCampaignId.get(prev.id) ?? [];
  const prevByKey = new Map(prevRecords.map((r) => [keyOf(r.towerId, r.aptCode), r.index]));
  const historyByKey = buildHistoryMap(orderedPrev, recordsByCampaignId);
  return computeConsumption(records, prevByKey, historyByKey);
}
