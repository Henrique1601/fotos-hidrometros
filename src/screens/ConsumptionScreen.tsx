import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, BarChart3, Droplets, AlertTriangle, Info, TrendingUp } from 'lucide-react';
import { db, Campaign, MeterRecord } from '../db/db';
import { TOWERS, towerTotalUnits, isValidCondoUnit } from '../lib/towers';
import {
  Consumption,
  computeConsumption,
  loadConsumption,
  selectPreviousCampaign,
  keyOf,
} from '../lib/consumption';
import { campaignLabel } from '../lib/utils';
import GlassCard from '../components/GlassCard';
import { Screen } from '../nav';
import { NotifyFn } from '../App';

interface Props {
  campaignId: number;
  go: (s: Screen) => void;
  toast: NotifyFn;
}

const EMPTY_CAMPAIGNS: Campaign[] = [];
const EMPTY_RECORDS: MeterRecord[] = [];

export default function ConsumptionScreen({ campaignId, go, toast }: Props) {
  const campaign = useLiveQuery(() => db.campaigns.get(campaignId), [campaignId]);
  const allCampaigns = useLiveQuery(() => db.campaigns.toArray(), []) ?? EMPTY_CAMPAIGNS;
  const records = useLiveQuery(() => db.records.where('campaignId').equals(campaignId).toArray(), [campaignId]) ?? EMPTY_RECORDS;

  const [consumption, setConsumption] = useState<Map<string, Consumption>>(new Map());
  const [loading, setLoading] = useState(true);

  const validRecords = useMemo(() => {
    const map = new Map<string, MeterRecord>();
    for (const r of records) {
      if (!isValidCondoUnit(r.towerId, r.aptCode)) continue;
      const key = `${r.towerId}:${r.aptCode}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, r);
      } else {
        map.set(key, {
          ...existing,
          ...r,
          photo: r.photo ?? existing.photo,
          index: r.index !== null && r.index !== undefined ? r.index : existing.index,
        });
      }
    }
    return Array.from(map.values());
  }, [records]);

  useEffect(() => {
    if (!campaign) return;
    let cancelled = false;
    loadConsumption(campaign, validRecords).then((map) => {
      if (!cancelled) {
        setConsumption(map);
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [campaign, validRecords]);

  const label = campaign ? campaignLabel(campaign.name, campaign.month, campaign.year) : '';
  const prevCampaign = useMemo(() => (campaign ? selectPreviousCampaign(allCampaigns, campaign) : null), [allCampaigns, campaign]);
  const hasIndices = useMemo(() => validRecords.some((r) => r.index !== null && r.index !== undefined), [validRecords]);

  const stats = useMemo(() => {
    const values = [...consumption.values()].filter((c) => c.consumption !== null);
    if (values.length === 0) return null;
    const consumptions = values.map((v) => v.consumption!);
    const total = consumptions.reduce((a, b) => a + b, 0);
    const avg = total / consumptions.length;
    const max = Math.max(...consumptions);
    const min = Math.min(...consumptions);
    const anomalies = values.filter((v) => v.status === 'anomaly').length;
    const highNormal = values.filter((v) => v.status === 'high-normal').length;
    const noBase = [...consumption.values()].filter((v) => v.status === 'no-base').length;
    return { total, avg, max, min, anomalies, highNormal, noBase, count: values.length };
  }, [consumption]);

  const chronologicalCampaigns = useMemo(() => {
    return [...allCampaigns].sort((a, b) => a.year - b.year || a.month - b.month);
  }, [allCampaigns]);

  const [historySummary, setHistorySummary] = useState<
    Array<{
      campaignId: number;
      label: string;
      totalConsumption: number;
      avgConsumption: number;
      unitsCount: number;
      anomaliesCount: number;
    }>
  >([]);

  useEffect(() => {
    let cancelled = false;
    async function loadMultiMonth() {
      if (chronologicalCampaigns.length < 2) {
        setHistorySummary([]);
        return;
      }
      const results: Array<{
        campaignId: number;
        label: string;
        totalConsumption: number;
        avgConsumption: number;
        unitsCount: number;
        anomaliesCount: number;
      }> = [];

      const historyByKey = new Map<string, number[]>();
      for (let i = 1; i < chronologicalCampaigns.length; i++) {
        const curr = chronologicalCampaigns[i];
        const prev = chronologicalCampaigns[i - 1];
        const currRecords = await db.records.where('campaignId').equals(curr.id!).toArray();
        const prevRecords = await db.records.where('campaignId').equals(prev.id!).toArray();
        const prevMap = new Map<string, number | null | undefined>(
          prevRecords.map((r) => [keyOf(r.towerId, r.aptCode), r.index]),
        );
        const compMap = computeConsumption(currRecords, prevMap, historyByKey);
        const validComps = [...compMap.values()].filter((c) => c.consumption !== null);
        for (const [k, c] of compMap.entries()) {
          if (c.consumption !== null && c.consumption >= 0) {
            const list = historyByKey.get(k);
            if (list) list.push(c.consumption);
            else historyByKey.set(k, [c.consumption]);
          }
        }
        if (validComps.length > 0) {
          const total = validComps.reduce((acc, c) => acc + c.consumption!, 0);
          const avg = total / validComps.length;
          const anomalies = validComps.filter((c) => c.status === 'anomaly').length;
          results.push({
            campaignId: curr.id!,
            label: campaignLabel(curr.name, curr.month, curr.year),
            totalConsumption: total,
            avgConsumption: avg,
            unitsCount: validComps.length,
            anomaliesCount: anomalies,
          });
        }
      }
      if (!cancelled) {
        setHistorySummary(results);
      }
    }
    void loadMultiMonth();
    return () => {
      cancelled = true;
    };
  }, [chronologicalCampaigns]);

  const towerStats = useMemo(() => {
    return TOWERS.map((tower) => {
      const total = towerTotalUnits(tower);
      const towerConsumptions = validRecords
        .filter((r) => r.towerId === tower.id && r.index !== null && r.index !== undefined)
        .map((r) => {
          const c = consumption.get(keyOf(r.towerId, r.aptCode));
          return { aptCode: r.aptCode, ...c };
        })
        .filter((c) => c.consumption !== null);
      const avg = towerConsumptions.length > 0
        ? towerConsumptions.reduce((a, b) => a + (b.consumption ?? 0), 0) / towerConsumptions.length
        : 0;
      const anomalies = towerConsumptions.filter((c) => c.status === 'anomaly').length;
      return { tower, total, indexed: towerConsumptions.length, avg, anomalies };
    });
  }, [validRecords, consumption]);

  const handleExportPdf = async () => {
    toast('Exportando relatório…');
    const { buildPdf } = await import('../lib/exportPdf');
    const { blob, name } = await buildPdf(campaign!, false);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    toast('PDF exportado!');
  };

  if (!campaign) return null;

  return (
    <div>
      <header className="app-header">
        <button className="icon-btn glass" onClick={() => go({ name: 'home' })} aria-label="Voltar">
          <ArrowLeft size={18} />
        </button>
        <div className="header-center">
          <h1 className="header-title">Consumo</h1>
          <p className="header-sub">{label}</p>
        </div>
        <span className="header-spacer" />
      </header>

      {loading ? (
        <GlassCard className="empty-state">
          <BarChart3 size={28} />
          <p>Calculando consumo…</p>
        </GlassCard>
      ) : stats ? (
        <div className="consumption-grid">
          <GlassCard className="consumption-summary">
            <div className="consumption-stat">
              <TrendingUp size={16} />
              <span className="consumption-stat-label">Média</span>
              <span className="consumption-stat-value">{stats.avg.toFixed(1)} m³</span>
            </div>
            <div className="consumption-stat">
              <Droplets size={16} />
              <span className="consumption-stat-label">Total</span>
              <span className="consumption-stat-value">{stats.total.toFixed(0)} m³</span>
            </div>
            <div className="consumption-stat">
              <AlertTriangle size={16} />
              <span className="consumption-stat-label">Anomalias</span>
              <span className="consumption-stat-value consumption-stat-danger">{stats.anomalies}</span>
            </div>
            <div className="consumption-stat">
              <span className="consumption-stat-label">Sem base</span>
              <span className="consumption-stat-value consumption-stat-muted">{stats.noBase}</span>
            </div>
          </GlassCard>

          <GlassCard className="consumption-range">
            <span>Menor: {stats.min} m³</span>
            <span>·</span>
            <span>Maior: {stats.max} m³</span>
            {stats.highNormal > 0 && (
              <>
                <span>·</span>
                <span style={{ color: 'var(--cyan)' }}>{stats.highNormal} alto normal (histórico)</span>
              </>
            )}
          </GlassCard>

          <h3 className="section-title" style={{ margin: '16px 0 8px' }}>Por torre</h3>
          {towerStats.map(({ tower, total, indexed, avg, anomalies }) => (
            <GlassCard key={tower.id} className="tower-consumption-card">
              <div className="tower-consumption-header">
                <span className="tower-consumption-name">Torre {tower.id}</span>
                <span className="tower-consumption-meta">
                  {indexed}/{total} · {avg.toFixed(1)} m³
                </span>
              </div>
              <div className="tower-consumption-bar">
                <span
                  className={`tower-consumption-bar-fill ${anomalies > 0 ? 'tower-consumption-bar-anomaly' : ''}`}
                  style={{ width: `${total > 0 ? (indexed / total) * 100 : 0}%` }}
                />
              </div>
              {anomalies > 0 && (
                <span className="tower-consumption-anomaly">
                  <AlertTriangle size={12} /> {anomalies} anomalia{anomalies > 1 ? 's' : ''}
                </span>
              )}
            </GlassCard>
          ))}

          {historySummary.length > 0 && (
            <div className="consumption-history-section">
              <h3 className="section-title" style={{ margin: '22px 0 10px' }}>
                Comparativo Entre Meses
              </h3>
              <GlassCard className="consumption-history-card">
                <div className="history-bars-list">
                  {historySummary.map((item, idx) => {
                    const maxVal = Math.max(...historySummary.map((h) => h.totalConsumption)) || 1;
                    const pctWidth = Math.min(100, Math.max(12, (item.totalConsumption / maxVal) * 100));
                    const prevItem = historySummary[idx - 1];
                    let deltaPct: number | null = null;
                    if (prevItem && prevItem.totalConsumption > 0) {
                      deltaPct =
                        ((item.totalConsumption - prevItem.totalConsumption) /
                          prevItem.totalConsumption) *
                        100;
                    }

                    return (
                      <div key={item.campaignId} className="history-bar-row">
                        <div className="history-bar-header">
                          <span className="history-bar-label">{item.label}</span>
                          <span className="history-bar-val mono">
                            <strong>{item.totalConsumption.toFixed(0)} m³</strong>
                            <span className="history-bar-sub"> ({item.avgConsumption.toFixed(1)} m³/apt)</span>
                          </span>
                        </div>
                        <div className="history-bar-track">
                          <div
                            className={`history-bar-fill${item.campaignId === campaign.id ? ' is-current' : ''}`}
                            style={{ width: `${pctWidth}%` }}
                          />
                        </div>
                        {deltaPct !== null && (
                          <div className={`history-delta-badge ${deltaPct > 0 ? 'up' : 'down'}`}>
                            {deltaPct > 0
                              ? `+${deltaPct.toFixed(1)}% vs anterior`
                              : `${deltaPct.toFixed(1)}% vs anterior`}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </GlassCard>
            </div>
          )}

          <button className="btn-primary" onClick={handleExportPdf} style={{ marginTop: 16 }}>
            Exportar PDF
          </button>
        </div>
      ) : !prevCampaign && hasIndices ? (
        <GlassCard className="empty-state">
          <Info size={28} style={{ color: 'var(--cyan)' }} />
          <p style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>Campanha Base Inicial</p>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-dim)', maxWidth: 360, margin: '0 auto', lineHeight: 1.4 }}>
            Esta é a primeira campanha cadastrada ({label}). Os índices preenchidos servirão como base para o cálculo de consumo das próximas campanhas.
          </p>
        </GlassCard>
      ) : (
        <GlassCard className="empty-state">
          <BarChart3 size={28} />
          <p>Nenhum índice informado ainda.<br />Vá em "Índices" para preencher.</p>
        </GlassCard>
      )}
    </div>
  );
}
