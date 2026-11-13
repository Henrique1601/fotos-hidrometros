import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import { db, Campaign, MeterRecord } from '../db/db';
import { TOWERS, towerTotalUnits, towerUnits, isValidCondoUnit } from './towers';
import { campaignLabel, sideLabel } from './utils';
import { loadConsumption, keyOf, ConsumptionStatus } from './consumption';
import { NamedBlob } from './exportZip';

export interface ExcelOptions {
  towerId?: string;
}

function formatStatusLabel(status: ConsumptionStatus | undefined, hasCurrentIndex: boolean): string {
  if (!hasCurrentIndex) return 'Sem leitura';
  switch (status) {
    case 'anomaly':
      return 'Anomalia';
    case 'high-normal':
      return 'Normal (Histórico)';
    case 'ok':
      return 'OK';
    default:
      return 'Sem base';
  }
}

export async function buildExcel(campaign: Campaign, opts: ExcelOptions = {}): Promise<NamedBlob> {
  const all = await db.records.where('campaignId').equals(campaign.id!).toArray();

  const uniqueMap = new Map<string, MeterRecord>();
  for (const r of all) {
    if (!isValidCondoUnit(r.towerId, r.aptCode)) continue;
    const key = keyOf(r.towerId, r.aptCode);
    const existing = uniqueMap.get(key);
    if (!existing) {
      uniqueMap.set(key, r);
    } else {
      uniqueMap.set(key, {
        ...existing,
        ...r,
        photo: r.photo ?? existing.photo,
        index: r.index !== null && r.index !== undefined ? r.index : existing.index,
      });
    }
  }

  const targetTowers = opts.towerId ? TOWERS.filter((t) => t.id === opts.towerId) : TOWERS;
  const records: MeterRecord[] = [];
  for (const tower of [...targetTowers].sort((a, b) => a.id.localeCompare(b.id))) {
    const units = towerUnits(tower).sort((a, b) => a.floor - b.floor || a.unit - b.unit);
    for (const u of units) {
      const existing = uniqueMap.get(keyOf(tower.id, u.aptCode));
      if (existing) {
        records.push(existing);
      } else {
        records.push({
          campaignId: campaign.id!,
          towerId: tower.id,
          floor: u.floor,
          unit: u.unit,
          side: u.side,
          aptCode: u.aptCode,
          photo: null,
          index: null,
          capturedAt: 0,
          updatedAt: 0,
        });
      }
    }
  }

  const consumption = await loadConsumption(campaign, records);

  const rows: (string | number)[][] = [['Torre', 'Ap', 'Lado', 'Índice Anterior', 'Índice Atual', 'Consumo']];
  for (const r of records) {
    const c = consumption.get(keyOf(r.towerId, r.aptCode));
    rows.push([
      `Torre ${r.towerId}`,
      r.aptCode,
      sideLabel(r.side),
      c?.previousIndex !== null && c?.previousIndex !== undefined ? c.previousIndex : '',
      r.index !== null && r.index !== undefined ? r.index : '',
      c?.consumption ?? '',
    ]);
  }

  const idxSheet = XLSX.utils.aoa_to_sheet(rows);
  idxSheet['!cols'] = [
    { wch: 10 },
    { wch: 8 },
    { wch: 10 },
    { wch: 16 },
    { wch: 14 },
    { wch: 10 },
  ];

  const towers = new Map<string, { total: number; photos: number; indices: number }>();
  for (const t of targetTowers) {
    towers.set(t.id, { total: towerTotalUnits(t), photos: 0, indices: 0 });
  }
  for (const r of records) {
    const t = towers.get(r.towerId);
    if (!t) continue;
    if (r.photo) t.photos++;
    if (r.index !== null && r.index !== undefined) t.indices++;
  }
  const sumRows: (string | number)[][] = [['Torre', 'Unidades', 'Fotos', 'Índices']];
  for (const [id, t] of [...towers.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    sumRows.push([`Torre ${id}`, t.total, t.photos, t.indices]);
  }
  if (campaign.leiturista) {
    sumRows.push([]);
    sumRows.push(['Leiturista:', campaign.leiturista]);
  }
  const sumSheet = XLSX.utils.aoa_to_sheet(sumRows);
  sumSheet['!cols'] = [{ wch: 10 }, { wch: 10 }, { wch: 8 }, { wch: 10 }];

  const consRows: (string | number)[][] = [
    ['Torre', 'Ap', 'Índice Anterior', 'Índice Atual', 'Consumo', 'Status'],
  ];
  for (const r of records) {
    const c = consumption.get(keyOf(r.towerId, r.aptCode));
    const hasCurrentIndex = r.index !== null && r.index !== undefined;
    consRows.push([
      `Torre ${r.towerId}`,
      r.aptCode,
      c?.previousIndex !== null && c?.previousIndex !== undefined ? c.previousIndex : '',
      hasCurrentIndex ? r.index! : '',
      c?.consumption !== null && c?.consumption !== undefined ? c.consumption : '',
      formatStatusLabel(c?.status, hasCurrentIndex),
    ]);
  }
  const consSheet = XLSX.utils.aoa_to_sheet(consRows);
  consSheet['!cols'] = [
    { wch: 10 },
    { wch: 8 },
    { wch: 16 },
    { wch: 14 },
    { wch: 10 },
    { wch: 18 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, idxSheet, 'Índices');
  XLSX.utils.book_append_sheet(wb, consSheet, 'Consumo');
  XLSX.utils.book_append_sheet(wb, sumSheet, 'Resumo');

  const baseName = campaignLabel(campaign.name, campaign.month, campaign.year);
  const name = opts.towerId ? `${baseName} · Torre ${opts.towerId}` : baseName;
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return { blob, name: `${name}-indices.xlsx` };
}

export async function exportExcel(campaign: Campaign, opts: ExcelOptions = {}): Promise<void> {
  const { blob, name } = await buildExcel(campaign, opts);
  saveAs(blob, name);
}
