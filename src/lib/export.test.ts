import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, Campaign } from '../db/db';
import { buildPhotosZip } from './exportZip';
import { buildExcel } from './exportExcel';
import { CONDO_TOTAL_UNITS, TOWERS, towerUnits } from './towers';

describe('exportZip e exportExcel', () => {
  beforeEach(async () => {
    await db.campaigns.clear();
    await db.records.clear();
  });

  it('exporta fotos no ZIP organizadas apenas por torre (sem subpasta de andar)', async () => {
    const campaignId = await db.campaigns.add({
      name: 'Outubro',
      month: 10,
      year: 2026,
      status: 'collecting',
      createdAt: 1,
      updatedAt: 1,
    });
    const campaign = (await db.campaigns.get(campaignId)) as Campaign;
    const photo = new Blob(['fake-jpg'], { type: 'image/jpeg' });

    await db.records.bulkAdd([
      {
        campaignId,
        towerId: 'A',
        floor: 3,
        unit: 1,
        side: 'right',
        aptCode: '31',
        photo,
        index: 100,
        capturedAt: 10,
        updatedAt: 10,
      },
      {
        campaignId,
        towerId: 'B',
        floor: 20,
        unit: 1,
        side: 'right',
        aptCode: '201',
        photo,
        index: 2800,
        capturedAt: 10,
        updatedAt: 10,
      },
    ]);

    const { blob, name } = await buildPhotosZip(campaign);
    expect(name).toContain('-fotos.zip');

    const loaded = await JSZip.loadAsync(await blob.arrayBuffer());
    const filePaths = Object.keys(loaded.files).filter((p) => !loaded.files[p].dir);

    expect(filePaths).toContain('Torre A/A-31.jpg');
    expect(filePaths).toContain('Torre B/B-201.jpg');
    expect(filePaths.some((p) => p.includes('Andar '))).toBe(false);
  });

  it('exporta todos os 1435 apartamentos na aba Consumo e Índices, incluindo Torre B ap 201 sem leitura, e aplica Normal (Histórico)', async () => {
    const c1 = await db.campaigns.add({
      name: 'Julho',
      month: 7,
      year: 2026,
      status: 'done',
      createdAt: 1,
      updatedAt: 1,
    });
    const c2 = await db.campaigns.add({
      name: 'Agosto',
      month: 8,
      year: 2026,
      status: 'done',
      createdAt: 2,
      updatedAt: 2,
    });
    const c3 = await db.campaigns.add({
      name: 'Setembro',
      month: 9,
      year: 2026,
      status: 'done',
      createdAt: 3,
      updatedAt: 3,
    });
    const c4 = await db.campaigns.add({
      name: 'Outubro',
      month: 10,
      year: 2026,
      status: 'collecting',
      createdAt: 4,
      updatedAt: 4,
    });

    const prevRecords: Array<{
      campaignId: number;
      towerId: string;
      floor: number;
      unit: number;
      side: 'left' | 'right';
      aptCode: string;
      photo: null;
      index: number;
      capturedAt: number;
      updatedAt: number;
    }> = [];

    for (const t of TOWERS) {
      for (const u of towerUnits(t)) {
        const isHighUser = t.id === 'A' && u.aptCode === '31';
        const step = isHighUser ? 42 : 12;
        prevRecords.push(
          {
            campaignId: c1,
            towerId: t.id,
            floor: u.floor,
            unit: u.unit,
            side: u.side,
            aptCode: u.aptCode,
            photo: null,
            index: 100,
            capturedAt: 1,
            updatedAt: 1,
          },
          {
            campaignId: c2,
            towerId: t.id,
            floor: u.floor,
            unit: u.unit,
            side: u.side,
            aptCode: u.aptCode,
            photo: null,
            index: 100 + step,
            capturedAt: 2,
            updatedAt: 2,
          },
          {
            campaignId: c3,
            towerId: t.id,
            floor: u.floor,
            unit: u.unit,
            side: u.side,
            aptCode: u.aptCode,
            photo: null,
            index: 100 + step * 2,
            capturedAt: 3,
            updatedAt: 3,
          },
        );

        // Na campanha atual (c4), omitimos propositalmente Torre B ap 201 para simular falta de leitura/registro
        if (!(t.id === 'B' && u.aptCode === '201')) {
          prevRecords.push({
            campaignId: c4,
            towerId: t.id,
            floor: u.floor,
            unit: u.unit,
            side: u.side,
            aptCode: u.aptCode,
            photo: null,
            index: 100 + step * 3,
            capturedAt: 4,
            updatedAt: 4,
          });
        }
      }
    }

    await db.records.bulkAdd(prevRecords);

    const currentCampaign = (await db.campaigns.get(c4)) as Campaign;
    const { blob } = await buildExcel(currentCampaign);
    const buffer = await blob.arrayBuffer();
    const wb = XLSX.read(buffer, { type: 'array' });

    const idxRows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Índices'], { header: 1 });
    const consRows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Consumo'], { header: 1 });

    // Cabeçalho + 1435 unidades
    expect(idxRows.length - 1).toBe(CONDO_TOTAL_UNITS);
    expect(consRows.length - 1).toBe(CONDO_TOTAL_UNITS);
    expect(CONDO_TOTAL_UNITS).toBe(1435);

    const b201Row = consRows.find((r) => r[0] === 'Torre B' && String(r[1]) === '201');
    expect(b201Row).toBeDefined();
    expect(b201Row?.[5]).toBe('Sem leitura');

    const a31Row = consRows.find((r) => r[0] === 'Torre A' && String(r[1]) === '31');
    expect(a31Row).toBeDefined();
    expect(a31Row?.[4]).toBe(42);
    expect(a31Row?.[5]).toBe('Normal (Histórico)');
  });
});
